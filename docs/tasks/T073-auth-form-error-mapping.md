# T073 — 로그인·가입 폼 에러 매핑 정리

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-06
- 완료: 2026-12-06

## 배경

리팩터링 1라운드 항목이다. 동작은 바꾸지 않는다.

- `apps/web/src/features/auth/login-screen.tsx`·`signup-screen.tsx`의 `onSubmitAsync` catch 블록이 서버 에러를 폼 에러로
  바꾸는 같은 분기를 따로 들고 있다: RATE_LIMITED(appCode)·TOO_MANY_REQUESTS(폴백) → `t.auth.rateLimited`,
  SERVER_BUSY·SERVICE_UNAVAILABLE → `t.auth.serverBusy`, 나머지 → `t.common.error.unexpected`.
- 계정 보호 명령의 에러 문구 매핑은 이미 `apps/web/src/features/auth/account-errors.ts`(`accountErrorMessage`)에 모여 있다.

## 작업 내용

- 고정 테스트 `apps/web/src/features/auth/auth-form-errors.test.tsx`를 먼저 추가한다. 화면을 렌더링해 제출하고
  로그인(INVALID_CREDENTIALS·UNAUTHORIZED → 비밀번호 필드), 가입(EMAIL_TAKEN·CONFLICT → 이메일 필드,
  PASSWORD_TOO_COMMON → 비밀번호 필드), 공통(RATE_LIMITED·SERVER_BUSY의 appCode/폴백, 알 수 없는 오류)을 검증한다.
- 공통 분기를 `account-errors.ts`의 `authFormErrorMessage(error, t)`로 옮기고 두 화면은 필드 귀속 분기만 남긴 뒤
  `formError(authFormErrorMessage(error, t))`로 끝낸다.
- 기각: 필드 귀속 분기까지 한 함수로 합치는 안. 화면마다 스키마·필드가 달라 `fieldErrors` 타입 추론이 흐려진다.
- 기각: `accountErrorMessage`와 합치는 안. 문구 키(`t.settings.security.error.*` vs `t.auth.*`)와 폴백 규칙이 달라 동작이 바뀐다.

## 완료 기준

- [x] 고정 테스트가 리팩터 전후 모두 통과
- [x] 루트에서 `bun run typecheck && bun run test && bun run check && bun run lint:deps && bun run build` 통과

## 대화 기록

> **사용자**: 너는 tooday 리팩터링 1라운드의 T073 담당 개발 세션이다. [중략]
> 목표: 로그인·가입 화면의 서버 에러→폼 에러 매핑 중복(RATE_LIMITED·SERVER_BUSY 등)을 `account-errors.ts`로 합친다. 동작은 바꾸지 않는다. [중략]

## 작업 로그

- 2026-12-06: 고정 테스트 추가(20개 통과) 후 커밋. `authFormErrorMessage`로 공통 매핑을 옮기고 고정 테스트·auth 테스트 전체 통과 확인.
