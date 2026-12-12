# T125 — 세션 라이브니스와 cutoff 조회를 함께

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-12
- 완료: 2026-12-12

## 배경

`apps/bff/src/modules/auth/session-liveness.ts`의 `verifyLiveSession`이 세션 라이브니스(`refreshTokens.isSessionLive`)를 기다린 뒤에
cutoff(`users.getSessionCutoff`)를 조회한다(32~33행). 두 조회는 서로의 결과를 쓰지 않는데 차례로 기다려,
인증이 필요한 모든 tRPC 요청(`trpc/context.ts`)과 SSE(`modules/auth/middleware.ts`)가 왕복을 두 번 기다린다.

MDN `Promise.all`: 모든 프로미스가 이행되면 이행하고, 하나라도 거부되면 곧바로 거부한다. 그래서 둘 중 하나가 실패하면
지금처럼 `catch`로 가 거부한다(fail-closed). `bun-types`의 `redis.d.ts`에서 `RedisClient`는 `enableAutoPipelining`이 기본 `true`라
같은 틱에 보낸 명령을 함께 보낸다.

측정: 메모리 저장소에 조회마다 지연을 넣고 200번 검증한 평균이 지연 1ms에서 2.33ms → 1.26ms, 5ms에서 10.35ms → 5.27ms다.

## 작업 내용

- 두 조회를 `Promise.all([refreshTokens.isSessionLive(claims.sessionId), users.getSessionCutoff(claims.userId)])`로 함께 시작하고,
  결과 판단(세션이 없으면, 사용자가 없으면, cutoff 전에 발급됐으면 거부)은 그대로 둔다.

바뀌지 않는 것:

- 받아들이고 거부하는 경우와 그 결과. 어느 조회든 실패하면 거부한다.
- 폐기된 세션도 이제 cutoff를 조회한다. 결과는 같다. Redis가 없는 배포에서 cutoff 캐시가 비었을 때는 요청 하나가 DB 연결 둘을 함께 쓴다.

건드리지 않는 것:

- `isSessionLive`, `getSessionCutoff`와 cutoff 캐시.

## 완료 기준

- [x] 두 조회가 서로를 기다리지 않고 함께 시작한다는 테스트(바꾸기 전 코드, 순서만 바꾼 차례 조회에서 실패)
- [x] 어느 조회가 실패해도 거부한다는 테스트(실패를 무시하는 `Promise.allSettled`에서 실패)
- [x] CI의 bff typecheck, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> **Claude**: 좋아요, 22회차부터는 개선 회차로 이어갈게요.
>
> - **목표:** 기존 기능의 성능 개선이나 문제 해결, 그리고 읽기 쉽고 확장하기 쉬운 코드예요.
> - **경계:** 화면에서 보이는 기능은 그대로 두고, 내부 동작은 바뀌어도 돼요.
> - **원칙과 절차:** 리팩토링 회차와 같아요. 설계, 개발, 리뷰 세션을 따로 두고 PR 2개씩, 지적 없고 CI 초록이면 자동 머지해요.
## 작업 로그

- 2026-12-12: 세션 라이브니스와 cutoff 조회를 함께 시작하게 했다.
  검증: bff tsc, `biome check`, `lint:deps`, bff 전체 테스트 통과.
