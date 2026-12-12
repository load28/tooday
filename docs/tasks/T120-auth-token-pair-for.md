# T120 — 리프레시 세션에서 토큰 쌍 만들기를 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-12
- 완료: 2026-12-12

## 배경

`apps/bff/src/modules/auth/router.ts`의 `createAuthRouter`가 리프레시 세션 하나로 토큰 쌍(`TokenPair`)을 만드는 같은 일을 두 벌 가진다.

- `issueTokens`(40~46행) — 로그인·가입·비밀번호 변경에서 새 세션을 발급한 뒤
- `refresh` 프로시저(137~140행) — 리프레시 토큰을 회전한 뒤

둘 다 세션의 `userId`·`sessionId`로 액세스 토큰을 서명하고, 세션의 리프레시 원문을 짝으로 붙인다.
두 벌이라 액세스 서명에 넣는 값을 한쪽만 바꾸면, 로그인으로 받은 액세스와 회전으로 받은 액세스가
서로 다른 세션(sid)을 가리킬 수 있다. 세션 라이브니스는 액세스의 `sid`로 세션을 찾으므로 이 둘은 늘 같아야 한다.

## 작업 내용

- `createAuthRouter` 맨 위에 지역 함수를 둔다.
  `const tokenPairFor = async ({ userId, sessionId, token }: RefreshToken): Promise<TokenPair>`.
  본문은 `{ accessToken: await accessTokens.sign({ userId, sessionId }), refreshToken: token }`이다.
- `issueTokens`는 `tokenPairFor(await refreshTokens.issue(userId))` 한 줄로 바꾼다.
- `refresh` 프로시저는 `const tokens = await tokenPairFor(rotated);`로 바꾼다.
- `ports.ts`의 `RefreshToken` 타입을 import에 더한다.

건드리지 않는 것:

- `ctx.setAuthCookies`와 `ctx.isNativeClient` 분기. 프로시저마다 응답 모양이 달라(`{ user, ...tokens }`, `{ ok, ...tokens }`, `{ ok, tokens }`) 묶지 않는다.
- `issueTokens`라는 이름과 그 위 주석. 세 프로시저가 쓰는 "새 세션 발급" 단계는 그대로 남는다.

바뀌지 않는 것:

- 서명하는 값과 순서가 같다. 액세스를 먼저 서명하고 리프레시 원문을 붙인다.
- 응답·쿠키·보안 이벤트가 같다. 같은 파일 안의 변경이라 `lint:deps` 규칙 안이다.

근거:

- 세션 계약 `apps/bff/src/modules/auth/ports.ts`의 `RefreshToken`(`token`·`userId`·`sessionId`)과
  `RefreshTokenStore.issue`·`rotate`가 같은 `RefreshToken`을 돌려준다는 설명.
- `isSessionLive` 설명: 매 요청 액세스 JWT 검증 뒤 `sid`로 세션을 확인한다.
- 회귀는 `app.test.ts`의 `auth.refresh`·`auth.logout` 테스트가 본다. 회전으로 받은 액세스가 인증되고,
  재사용 탐지나 로그아웃으로 세션이 죽으면 그 액세스도 401이 된다.

## 완료 기준

- [x] 리프레시 세션으로 액세스를 서명해 토큰 쌍을 만드는 코드가 `router.ts`에 한 번만 있다
- [x] CI의 bff typecheck, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **사용자**: 그래 그럼 하던 작업을 계속하자 내가 크레딧 다 소진되면 너한테 멈추라고 할게
>
> **Claude**: 네, 18회차부터 다시 시작할게요. 멈추라고 하실 때까지 회차를 이어갈게요.

## 작업 로그

- 2026-12-12: `issueTokens`와 `refresh`의 토큰 쌍 만들기를 `tokenPairFor`로 옮겼다.
  검증: bff tsc, `biome check`, `lint:deps` 통과. 로컬 PostgreSQL 16 임시 클러스터와 Redis로 bff 전체 테스트를 돌렸다(실패 0).
