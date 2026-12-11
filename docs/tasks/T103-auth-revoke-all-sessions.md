# T103 — auth 라우터의 세션 전부 폐기를 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/modules/auth/router.ts`의 `changePassword`, `logoutAll`, `deleteAccount` 세 프로시저가 같은 두 줄을
반복한다. `await refreshTokens.revokeAllForUser(ctx.userId);`로 그 사용자의 리프레시 토큰을 모두 폐기하고,
`ctx.sseConnections.closeAllForUser(ctx.userId);`로 그 사용자의 SSE 연결을 모두 끊는다. "세션을 전부 폐기하면 SSE도
끊는다"는 한 규칙이 세 곳에 흩어져 있어, 한 곳에서 한 줄만 빠져도 나머지와 어긋날 수 있다.

테스트도 이 규칙을 일부만 고정한다. SSE가 끊기는지는 Redis 묶음 테스트에서만 세 프로시저를 모두 보고, Redis 없는
인메모리 묶음에서는 `logoutAll`만 본다.

## 작업 내용

- 라우터 팩토리 안 `reauthenticate` 아래에 로컬 헬퍼 `revokeAllSessions`를 둔다. T101의 `requireProject`, 이 라우터의
  `issueTokens`, `reauthenticate`와 같은 패턴이다.

  ```ts
  const revokeAllSessions = async (ctx: { userId: string; sseConnections: SseConnectionRegistry }): Promise<void> => {
    await refreshTokens.revokeAllForUser(ctx.userId);
    ctx.sseConnections.closeAllForUser(ctx.userId);
  };
  ```

- 세 프로시저의 두 줄을 `await revokeAllSessions(ctx);`로 바꾼다. `SseConnectionRegistry`는
  `#bff/platform/connection-limiter`에서 타입으로만 가져온다.
- `setSessionsValidAfter`는 `changePassword`와 `logoutAll` 두 곳에만 있어 헬퍼 밖에 그대로 둔다.
- `multi-instance.test.ts`의 "Redis 없음" describe에 테스트 2개를 더한다. `changePassword`와 `deleteAccount`가 이
  인스턴스의 SSE를 끊는지 본다. 기존 `logoutAll` 테스트와 같은 형태다.

바뀌지 않는 것:

- 세 프로시저의 실행 순서는 전과 같다. 헬퍼는 리프레시 폐기를 기다린 뒤 SSE를 끊고, 각 프로시저는 헬퍼가 끝난 뒤
  다음 단계로 간다.
- 프로시저의 `ctx`는 헬퍼 인자 타입이 요구하는 `userId`와 `sseConnections`를 가지므로 그대로 넘긴다.

근거:

- TypeScript Handbook, Type Compatibility: 구조적 타입에서는 대상 타입의 멤버만 검사하므로, 멤버가 더 많은 값도
  넘길 수 있다. https://www.typescriptlang.org/docs/handbook/type-compatibility.html

테스트가 가르지 못하는 것:

- `deleteAccount`의 리프레시 폐기는 지금 테스트가 가르지 못한다. 사용자가 삭제되면 그 리프레시로 회전해도 어차피
  401이 되어, 응답만 보는 테스트로는 폐기 여부가 드러나지 않기 때문이다. 헬퍼에서
  `revokeAllForUser`를 빼면 `app.test.ts`의 `changePassword`, `logoutAll` 테스트 2개만 실패한다.

## 완료 기준

- [x] `revokeAllForUser`와 `closeAllForUser`를 부르는 코드가 라우터에 한 번만 있다
- [x] 새 테스트가 바꾸기 전 라우터에서도 통과한다
- [x] 헬퍼에서 `closeAllForUser`를 빼면 Redis 없이 테스트 3개가 실패한다
- [x] bff `tsc --noEmit`, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **Claude**: 주간 사용량이 17%라 새 아키텍처 세션으로 12회차를 시작할게요.
>
> **Claude**: 12회차 아키텍처 세션이 T102, T103 설계를 시작했어요. 설계가 오면 개발 세션을 새로 띄울게요.
>
> **Claude**: 12회차 설계가 나왔고, 개발 세션 두 개를 새로 띄웠어요.
>
> - **T102 (web):** 업무 액션 네 곳의 "붙잡고, 끝나면 반드시 놓기" 코드를 `whileRetained` 헬퍼 하나로 모아요. 실패한 액션이 GC를 막지 않는지 보는 테스트도 더해요.
> - **T103 (bff):** 비밀번호 변경, 전체 로그아웃, 계정 삭제 세 곳에서 반복되던 "세션 전부 폐기 + SSE 끊기"를 `revokeAllSessions` 헬퍼 하나로 모아요. Redis 없는 경우의 SSE 끊김 테스트도 더해요.
>
> **Claude**: 설계에 그대로 동의합니다. 바로 구현합니다.

## 작업 로그

- 2026-12-11: `revokeAllSessions` 헬퍼로 세 곳의 세션 전부 폐기를 모으고 테스트 2개를 더했다. 검증: bff tsc,
  `biome check`, `lint:deps` 통과. 로컬 PostgreSQL 16 임시 클러스터와 Redis로 bff 전체 테스트 550개(실패 0)를 돌렸다.
  새 테스트는 바꾸기 전 라우터에서도 통과했다. 헬퍼에서 `closeAllForUser`를 빼면 Redis 없이 테스트 3개가 실패하고,
  `revokeAllForUser`를 빼면 `app.test.ts`의 테스트 2개가 실패하는 것을 확인하고 되돌렸다.
