# T097 — tRPC 에러 판별을 form.ts에서 분리

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/web/src/shared/form.ts`는 폼 헬퍼와 tRPC 에러 판별(`TRPC_ERROR_CODES`, `TrpcErrorCode`, `hasTrpcErrorCode`,
`appErrorCodeOf`, `hasAppErrorCode`)을 함께 담았다. 그래서 폼과 관계없는 `router.tsx`와
`features/auth/account-errors.ts`가 에러 판별을 `@/shared/form`에서 가져왔다.
`form.test.ts`의 테스트도 모두 에러 판별 테스트였다.

## 작업 내용

- `apps/web/src/shared/trpc-error.ts`를 새로 만들고 위 다섯 개를 import(`AppRouter`, `@tooday/shared`,
  `isTRPCClientError`)와 함께 그대로 옮긴다.
- `form.ts`에는 `FieldMessage`, `FormMessages`, `useFormMessages`, `fieldErrors`, `formError`,
  `fieldErrorMessage`만 남긴다. `form.ts`에서 다시 내보내는 별칭은 두지 않는다.
- `form.test.ts`를 `git mv`로 `trpc-error.test.ts`로 옮기고 import 경로만 바꾼다.
- `router.tsx`, `features/auth/{account-errors.ts, login-screen.tsx, signup-screen.tsx}`,
  `features/projects/new-project-sheet.tsx`, `features/tasks/new-task-screen.tsx`의 import를 나눈다.

바뀌지 않는 것:

- 함수 본문과 런타임 동작.
- 테스트 내용. 파일 이름과 import 경로만 바뀐다.
- web 의존 규칙. `web-ui-no-query-or-transport` 규칙은 새 경로를 잡지 않는다(`lint:deps` 통과).

근거:

- FSD 문서 Layers의 Shared 절: 세그먼트는 생김새가 아니라 목적으로 나누고, 라이브러리 하나는 관심사 하나를 맡는다.
  https://feature-sliced.design/docs/reference/layers
- `docs/conventions/web-entities.md`: FSD는 단위별로 점진 채택한다.

## 완료 기준

- [x] `rg "@trpc|AppRouter" apps/web/src/shared/form.ts` 결과 0
- [x] `@/shared/form` import 중 에러 판별 함수를 가져오는 곳이 없다
- [x] web `tsc --noEmit`, `vitest run src/shared src/features`(65개), `lint:deps`, `biome check` 통과

## 대화 기록

> **Claude**: 주간 사용량이 12%라서 9회차를 바로 시작했습니다. 이번에도 새 아키텍처 세션이 PR 2개를 설계하고 있습니다.
>
> **Claude**: 9회차 설계가 나와서 새 개발 세션 두 곳에 넘겼습니다.
>
> - **T096:** 요청 ID 형식을 검사하는 같은 정규식이 bff의 두 파일에 따로 있습니다. 이 규칙을 한 곳에 두고 함께 씁니다.
> - **T097:** 웹의 form.ts에 섞여 있는 tRPC 에러 판별 함수를 별도 모듈로 옮깁니다. form.ts에는 폼 헬퍼만 남깁니다.
>
> [중략]
>
> **Claude**: 설계에 그대로 동의하고, 바로 구현을 시작합니다.
>
> - **범위:** form.ts의 tRPC 에러 판별은 설계에 적힌 4개와 `TrpcErrorCode` 타입뿐입니다. 나머지 6개는 모두 폼 헬퍼입니다.
> - **테스트:** form.test.ts의 테스트 2개는 모두 에러 판별 테스트라서, 파일 이름만 바꾸면 됩니다.
> - **import:** `@/shared/form`을 쓰는 곳은 설계에 적힌 6개 파일과 테스트뿐입니다.
>
> **Claude**: T097도 개발이 설계에 그대로 동의해서 구현을 시작했습니다.

## 작업 로그

- 2026-12-11: tRPC 에러 판별 다섯 개를 `shared/trpc-error.ts`로 옮기고, `form.test.ts`를 `trpc-error.test.ts`로
  옮겼다. 사용처 6곳의 import를 나눴다. 검증: web tsc, web 테스트 65개(src/shared, src/features), `lint:deps`,
  `biome check` 통과.
