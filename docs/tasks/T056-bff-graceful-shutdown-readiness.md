# T056 — BFF 정상 종료·준비 상태 확인·유휴 연결 시간

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-05
- 완료: 2026-12-05

## 배경

여러 BFF·웹 Pod를 AWS EKS에 Argo CD로 롤링 배포하는 것을 전제로 한다(ALB, RDS PostgreSQL, ElastiCache Redis, HPA).

- `apps/bff/src/index.ts` — `export default { port, fetch }`로 서버를 띄운다. SIGTERM을 처리하지 않아
  롤링 배포·스케일 인 때 처리 중 요청이 끊기고 SSE·DB 풀·Redis 구독이 정리되지 않는다.
- `apps/bff/src/app.ts:193` — `/health`는 항상 `ok`다. DB에 닿지 못해도 쿠버네티스는 트래픽을 계속 보낸다.
- Bun 서버 기본 `idleTimeout`은 10초다. SSE ping 주기는 25초(`app.ts:50`)라 스트림이 약 10초마다 끊긴다.
  재현: 14초 동안 쓰지 않는 스트림 응답을 Bun.serve 기본값으로 띄우면 12초에
  `[Bun.serve]: request timed out after 10 seconds`와 함께 연결이 끊긴다. 끊길 때마다 EventSource가 재접속하고,
  재접속은 인증 확인 + `change` 신호를 다시 보내 모든 탭이 `task.changes`를 약 10초마다 부른다.
  ALB idle timeout(기본 60초)보다 짧은 keep-alive도 502의 원인이 된다.

## 작업 내용

- `index.ts`가 `Bun.serve`를 직접 부르고 `idleTimeout`을 설정한다(`BFF_IDLE_TIMEOUT_SECONDS`, 기본 75초 —
  ALB 60초보다 길게, Bun 상한 255초).
- SIGTERM/SIGINT 처리: `/ready`를 503으로 바꾸고 drain 지연(`BFF_SHUTDOWN_DRAIN_DELAY_MS`, 프로덕션 기본 5초)만큼
  기다린 뒤 새 연결을 멈춘다. SSE를 모두 닫아 클라이언트가 다른 Pod로 다시 붙게 한다. 처리 중 요청은
  `BFF_SHUTDOWN_TIMEOUT_MS`(기본 20초)까지 기다리고, 주기 작업·동기화 브로커·DB 풀을 닫는다.
- `/health`는 liveness로 남기고 `/ready`(readiness)를 추가한다. DB `select 1`(2초 제한)이 실패하면 503.
  Redis는 대체 경로가 있어 준비 판단에 넣지 않는다 — 넣으면 Redis 장애 하나가 모든 Pod를 동시에 뺀다.
- 프로세스 수명 설정은 `platform/runtime-config.ts`로 분리한다(요청 처리 설정 `BffConfig`와 테스트 설정을 건드리지 않게).
- 기각: 쿠버네티스 `preStop` sleep만으로 drain — 앱이 /ready를 내리지 않으면 엔드포인트 제거와 경합한다. 둘 다 쓴다(T062).

## 완료 기준

- [x] `/ready`가 종료 중·DB 장애에 503, 정상 시 200
- [x] SIGTERM 시 SSE를 닫고 처리 중 요청을 기다린 뒤 종료
- [x] SSE가 10초에 끊기지 않는다
- [x] typecheck / check / lint:deps / bff test 통과

## 대화 기록

> **사용자**: 지금 서버가 여러곳에 아르고 cd를 이용해서 aws에 pod?형태로 배포한다는것을 가정하고 개선해야하는 부분들을 찾아봐
>
> **Claude**: 여러 Pod로 띄울 때 필요한 핵심 로직은 이미 상당 부분 들어 있습니다. 부족한 것은 **배포와 운영에 필요한 부분**입니다. [중략]
>
> **사용자**: 지금까지 나온내용도 각자 태스크로 만들어주고 코드적으로도 더 검토해서 분산환경에 문제가 될 수 있는 부분들을 모두 개선하거나 문제를 수정하자

## 작업 로그

- 2026-12-05: 태스크 생성. SSE가 끊기는 문제는 Bun.serve 기본값으로 직접 재현했다. 14초간 쓰지 않는 스트림이 12초에 `request timed out after 10 seconds`로 끊겼다.
- 2026-12-05: `Bun.serve` + `idleTimeout`, SIGTERM 정상 종료, `/ready` 추가. 검증: bff typecheck, `bun run check`,
  `bun run lint:deps` 위반 0, bff test 480 pass / 24 skip(Redis) / 0 fail. 로컬 PostgreSQL로 실제 기동 →
  `/ready` 200(`database: ok`), `/health` 200, SIGTERM → `shutdown_started` → `shutdown_completed forced=false` 후 종료 확인.
