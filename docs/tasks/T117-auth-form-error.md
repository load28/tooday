# T117 — 로그인·가입 폼의 공통 서버 오류 문구를 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-12
- 완료: 2026-12-12

## 배경

`apps/web/src/features/auth/login-screen.tsx:58`과 `signup-screen.tsx:61`의 `onSubmitAsync`가 catch 끝에서 같은 분기를 한 벌씩 가진다.

- appCode `RATE_LIMITED`나 tRPC `TOO_MANY_REQUESTS`면 `formError(t.auth.rateLimited)`
- appCode `SERVER_BUSY`나 tRPC `SERVICE_UNAVAILABLE`이면 `formError(t.auth.serverBusy)`
- 그 밖에는 `formError(t.common.error.unexpected)`

다른 것은 그 앞의 화면별 필드 오류뿐이다(로그인은 자격 증명 오류, 가입은 이메일 중복·흔한 비밀번호).
두 벌이라 한쪽만 고치면 같은 서버 응답에 로그인과 가입이 다른 문구를 보인다.

또 기존 테스트는 이 분기의 대부분을 보지 않는다. 설계에서 로그인의 appCode `RATE_LIMITED` 조건, appCode `SERVER_BUSY` 조건,
tRPC `SERVICE_UNAVAILABLE` 조건을 하나씩 빼도, 로그인·가입의 예상 밖 오류 문구를 다른 문구로 바꿔도 web 테스트가 모두 통과했다.
지금 테스트는 tRPC 코드만 있는 429와, 두 코드가 함께 오는 503만 화면으로 확인한다.

## 작업 내용

- `features/auth/auth-form-error.ts`를 새로 두고 `authFormError(error: unknown, t: Messages)`를 둔다.
  본문은 지금 두 화면의 세 분기 그대로이고 `formError(...)`를 돌려준다.
- 두 화면은 화면별 필드 오류 분기 뒤에 `return authFormError(error, t);` 한 줄로 끝낸다.
  두 화면의 `@/shared/form` import에서 더 쓰지 않는 `formError`를 뺀다.
- `features/auth/auth-form-error.test.ts`를 새로 두고 네 신호와 나머지를 하나씩 확인한다:
  appCode만 `RATE_LIMITED`, tRPC 코드만 `TOO_MANY_REQUESTS`, appCode만 `SERVER_BUSY`, tRPC 코드만 `SERVICE_UNAVAILABLE`,
  그리고 tRPC `UNAUTHORIZED`와 tRPC가 아닌 오류는 예상 밖 오류 문구. 반환값 전체(`{ form, fields: {} }`)를 비교한다.

건드리지 않는 것:

- 화면별 필드 오류 분기(로그인 `INVALID_CREDENTIALS`/`UNAUTHORIZED`, 가입 `EMAIL_TAKEN`/`CONFLICT`, `PASSWORD_TOO_COMMON`)와 그 순서.
- 설정 화면의 `account-errors.ts`. 문구 키(`t.settings.security.error.*`)와 판별 방식이 다른 별도 규칙이다.
- 폼 레벨 오류를 보여 주는 `form.Subscribe` JSX 두 벌. 목적이 다른 리팩토링이라 이번 범위가 아니다.

바뀌지 않는 것:

- 같은 오류에 같은 문구가 같은 순서의 판별로 나온다. 화면별 분기가 먼저라 순서도 그대로다.
- `onSubmitAsync`가 돌려주는 값의 모양이 같다(`formError`가 만드는 `{ form, fields: {} }`).
- `features/auth` 안의 파일이라 `lint:deps` 규칙 안이다.

근거:

- `@tanstack/form-core` 1.33.6 `src/utils.ts`의 `isGlobalFormValidationError`: 폼 검증기 반환값에 `fields` 키가 있으면 `{ form, fields }`로 보고
  폼 오류와 필드 오류를 나눈다. 그 규약은 `@/shared/form`의 `formError`가 이미 지키고, 새 함수는 그것을 그대로 쓴다.
- `@/shared/trpc-error`의 `hasAppErrorCode`·`hasTrpcErrorCode` 사용은 바뀌지 않는다.

## 완료 기준

- [x] 로그인·가입 폼의 한도·혼잡·예상 밖 오류 분기가 `auth-form-error.ts`에 한 번만 있다
- [x] 새 테스트가 네 신호 중 어느 하나를 빼거나 문구를 바꾸면 실패한다
- [x] CI의 web typecheck, `biome check`, `lint:deps`, web 전체 테스트 통과

## 대화 기록

> **사용자**: 그래 그럼 하던 작업을 계속하자 내가 크레딧 다 소진되면 너한테 멈추라고 할게
>
> **Claude**: 네, 18회차부터 다시 시작할게요. 멈추라고 하실 때까지 회차를 이어갈게요.

## 작업 로그

- 2026-12-12: 로그인·가입 화면의 공통 서버 오류 분기를 `authFormError`로 옮기고, 네 신호와 예상 밖 오류를 하나씩 보는 단위 테스트를 더했다.
  검증: web tsc, `biome check`, `lint:deps`, web 전체 테스트 통과.
