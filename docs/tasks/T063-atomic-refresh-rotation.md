# T063 — 리프레시 토큰 회전 원자화와 동시 갱신 유예

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-05
- 완료: 2026-12-05

## 배경

여러 BFF·웹 Pod를 AWS EKS에 Argo CD로 롤링 배포하는 것을 전제로 한다(ALB, RDS PostgreSQL, ElastiCache Redis, HPA).

- `apps/bff/src/modules/auth/adapters/redis.ts` `rotate` — GET → 옛 토큰 superseded 표시 SET → 새 토큰 write가 원자적이지 않고 유예 시간이 없다.
  - 두 탭이 같은 쿠키로 거의 동시에 refresh하면 뒤 요청이 superseded를 보고 재사용으로 판단해 세션을 폐기한다 → 모든 탭이 로그인 화면으로 간다.
    롤링 배포로 SSE가 동시에 끊기면 모든 탭이 동시에 refresh해 더 자주 일어난다.
  - 두 GET이 두 SET보다 먼저 끝나면 둘 다 성공해 한 세션에 유효한 토큰 체인이 둘 생긴다(재사용 탐지 우회).
- 회전 중 다른 Pod가 그 세션을 폐기(logout·재사용 탐지)하면, 회전의 write가 세션 키를 다시 만들어 폐기가 되살아난다.
- `apps/web/src/app/trpc.ts:47` — refresh single-flight가 탭 안에서만 동작한다.

- 대기 중인 [T018](T018-refresh-rotation-atomicity.md)(회전 원자성, SQL·Redis)과 범위가 겹친다. 이 태스크가 T018을 흡수하고, 완료할 때 T018도 함께 닫는다.

## 작업 내용

- Redis 회전을 Lua 스크립트 하나로 바꾼다: 세션이 살아 있고 토큰이 현재 것일 때만 교체한다.
  이미 교체된 토큰이 짧은 유예 시간(기본 20초) 안에 다시 오면 재사용으로 보지 않고 거절만 한다(세션 유지). 유예가 지난 재사용만 세션을 폐기한다.
- SQL은 세션 단위 트랜잭션 advisory lock(`pg_advisory_xact_lock(7002, hashtext(sessionId))`)으로 회전과 폐기를 직렬화하고,
  supersede는 `superseded_at IS NULL` 가드 UPDATE로 한 번만 성공시킨다.
- 유예 시간은 `BFF_REFRESH_REUSE_GRACE_MS`(기본 20초). 저장소 생성자 기본값은 0이라 기존 재사용 탐지 계약은 그대로다.
- SQL·메모리 저장소도 같은 계약(유예·폐기된 세션 부활 금지)을 따른다.
- 웹은 Web Locks로 탭 간 refresh를 하나로 묶는다. 갱신 성공 시각을 localStorage에 남기고,
  잠금 안에서 다른 탭이 이미 갱신했으면 다시 보내지 않는다. 서버가 유예로 거절해도 그 사이 다른 탭이 갱신했으면 성공으로 본다.

## 완료 기준

- [x] 동시 회전 두 개 중 하나만 성공하고 세션은 유지
- [x] 유예 밖 재사용은 세션 폐기
- [x] 회전 중 폐기된 세션이 되살아나지 않는다
- [x] BFF 테스트(Redis 포함) 통과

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
- 2026-12-05: Redis Lua 회전, SQL 세션 잠금 + 가드 UPDATE, 세 저장소 재사용 유예, 웹 탭 간 갱신 조율.
  검증: 세 저장소(memory·PostgreSQL·Redis) 동시 회전·유예·회전-폐기 경합 테스트, web test 133 pass,
  `scripts/ci/bff-test-no-skip.sh` 522 pass / 0 skip / 0 fail, `bun run check` 통과. T018도 함께 닫는다.
