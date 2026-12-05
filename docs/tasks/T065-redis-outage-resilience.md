# T065 — Redis 장애 내성과 클라이언트 오판 방지

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-05
- 완료: 2026-12-05

## 배경

여러 BFF·웹 Pod를 AWS EKS에 Argo CD로 롤링 배포하는 것을 전제로 한다(ALB, RDS PostgreSQL, ElastiCache Redis, HPA).

- `apps/web/src/app/trpc.ts:59-67` — refresh가 429가 아니면 네트워크 오류·5xx도 `false`(세션 상실)로 본다. Redis 장애로 refresh가 500이면 모든 사용자가 로그인 화면으로 간다.
- `apps/bff/src/modules/auth/refresh-token-store.ts:41`, `platform/rate-limit/create.ts:63`, `index.ts:54` — `new RedisClient(url)` 기본 재시도(10회)는 긴 장애 뒤 연결을 영영 포기할 수 있다(브로커 구독 연결만 무제한 재시도).
- Redis 명령에 타임아웃이 없다. 장애 중 요청이 ALB 타임아웃까지 매달릴 수 있다.
- `platform/rate-limit/failover.ts` — Redis 장애 시 메모리 대체 한도가 Pod마다 따로라 실제 한도가 Pod 수배가 된다.

## 작업 내용

- 웹: refresh 응답이 401/403일 때만 세션 상실. 5xx·네트워크 오류는 오류로 던져 재시도·화면 오류로 처리한다.
- BFF: Redis 클라이언트를 팩토리(`platform/redis/client.ts`)에서 만들고 재연결을 무제한으로 둔다. 모든 명령에 응답 상한(1초)을 건다
  (Proxy로 Promise를 돌려주는 메서드를 감싼다. 연결·구독 메서드는 제외).
  - 기각: `enableOfflineQueue: false` — 확인해 보니 첫 명령이 연결 전이라 바로 실패한다(`Connection is closed and offline queue is disabled`).
- readiness(`/ready`)에는 Redis를 넣지 않는다. 넣으면 Redis 장애 하나가 모든 Pod를 동시에 빼 전면 장애가 된다(T056).
- 세션 라이브니스는 Redis 오류 때 계속 거절(fail-closed)한다. 보안 경계라 바꾸지 않는다. 대신 클라이언트가 그 동안 로그아웃하지 않는다.
- 레이트 리밋 메모리 대체 한도를 `BFF_EXPECTED_REPLICAS`로 나눈다(기본 1).

## 완료 기준

- [x] refresh 5xx에 로그아웃하지 않는다(web test)
- [x] Redis 명령이 제한 시간 안에 실패한다
- [x] 대체 한도가 Pod 수로 나뉜다
- [x] 테스트 통과

## 대화 기록

> **사용자**: 지금 서버가 여러곳에 아르고 cd를 이용해서 aws에 pod?형태로 배포한다는것을 가정하고 개선해야하는 부분들을 찾아봐
>
> **Claude**: 여러 Pod로 띄울 때 필요한 핵심 로직은 이미 상당 부분 들어 있습니다. 부족한 것은 **배포와 운영에 필요한 부분**입니다. [중략]
>
> **사용자**: 지금까지 나온내용도 각자 태스크로 만들어주고 코드적으로도 더 검토해서 분산환경에 문제가 될 수 있는 부분들을 모두 개선하거나 문제를 수정하자
>
> **Claude**: (코드 추가 검토에서 나온 항목이다. 검토는 별도 에이전트가 읽기 전용으로 했고, 결과를 이 문서의 배경에 근거와 함께 옮겼다.)

## 작업 로그

- 2026-12-05: 태스크 생성.
- 2026-12-05: Redis 클라이언트 팩토리(무제한 재연결·명령 1초 상한), 레이트 리밋 대체 한도 ÷ `BFF_EXPECTED_REPLICAS`,
  웹 `RefreshUnavailableError`(5xx·네트워크). 검증: 명령 상한 단위 테스트, 대체 한도 테스트, web test 136 pass,
  `scripts/ci/bff-test-no-skip.sh` 529 pass / 0 skip / 0 fail.
