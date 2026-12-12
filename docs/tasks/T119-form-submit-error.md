# T119 — 폼 제출 오류 표시를 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-12
- 완료: 2026-12-12

## 배경

`onSubmitAsync`가 `formError(...)`로 돌려준 폼 오류를 보여 주는 JSX가 네 화면에 한 벌씩 똑같이 있다.

- `apps/web/src/features/auth/login-screen.tsx:141`
- `apps/web/src/features/auth/signup-screen.tsx:161`
- `apps/web/src/features/projects/new-project-sheet.tsx:139`
- `apps/web/src/features/tasks/new-task-screen.tsx:175`

네 벌 모두 `form.Subscribe`로 `state.errorMap.onSubmit`을 골라 문자열일 때만 `<Text variant="bodySm" tone="danger" align="center">`로 그린다.
폼 오류를 만드는 쪽(`formError`)은 `@/shared/form`에 한 번만 있는데, 읽어서 보여 주는 쪽은 화면마다 다시 쓴다.
한 화면만 스타일이나 조건을 바꾸면 같은 오류가 화면마다 다르게 보인다.
네 화면은 서로 다른 feature 슬라이스(auth·projects·tasks)라 공용 코드는 `shared/`에 있어야 한다(`web-no-cross-feature`).

또 새 프로젝트·새 태스크 화면의 폼 오류 표시는 어느 테스트도 보지 않는다(로그인·가입은 `auth-rate-limit`·`auth-server-busy` 테스트가 본다).

## 작업 내용

- `apps/web/src/shared/form-submit-error.tsx`를 새로 두고 컴포넌트 하나를 둔다.
  `export function FormSubmitError({ form }: { form: AnyFormApi })`.
  본문은 `useSelector(form.store, (state) => state.errorMap.onSubmit)`로 값을 고르고,
  문자열일 때만 지금과 같은 `<Text variant="bodySm" tone="danger" align="center">`로 그리며 아니면 `null`이다.
  `AnyFormApi`와 `useSelector`는 `@tanstack/react-form`에서 가져온다.
- 네 화면의 `form.Subscribe … errorMap.onSubmit` 블록을 `<FormSubmitError form={form} />`로 바꾸고
  `import { FormSubmitError } from '@/shared/form-submit-error';`를 더한다. 제출 버튼의 `form.Subscribe`는 화면마다 조건이 달라 그대로 둔다.
- `apps/web/src/shared/form-submit-error.test.tsx`를 새로 둔다(jsdom). 작은 `useForm` 폼에 컴포넌트를 붙여 두 가지를 고정한다.
  - 제출 검증이 `formError(문구)`를 돌려주면 그 문구를 보여 준다.
  - 제출 검증이 `fieldErrors(...)`만 돌려주면 필드에는 오류가 붙고 폼 오류 자리에는 아무것도 그리지 않는다.

건드리지 않는 것:

- `@/shared/form.ts`. JSX가 없는 `.ts` 파일이라 컴포넌트를 넣으려면 확장자를 바꿔야 한다. 새 파일로 둔다.
- `new-task-screen.tsx`의 `useStore` 세 줄. 지원 중단 별칭이지만 이 PR의 목적(폼 오류 표시)과 다르다.
- `task-detail-screen.tsx`·`settings-*`의 오류 문구. 폼이 아니라 뮤테이션 상태로 그리는 다른 구조다.

바뀌지 않는 것:

- 그려지는 요소와 스타일, 조건(문자열일 때만)이 같다.
- 구독 방식이 같다. `form.Subscribe`는 내부에서 `useSelector(form.store, selector)`를 부르는 컴포넌트이고, 새 컴포넌트도 같은 호출을 한다.
  다시 그려지는 범위도 전과 같이 그 자리 하나뿐이다.
- 의존 방향은 `features → shared`, `shared → shared/ui`라 `lint:deps` 규칙 안이다.

근거:

- `@tanstack/react-form` 1.33.6 `dist/esm/useForm.js`의 `LocalSubscribe`: `form.Subscribe`의 본문이 `useSelector(form.store, selector)`다.
- `@tanstack/react-store` 0.11.4 `dist/useStore.d.ts`: `useStore`는 `useSelector`의 지원 중단 별칭이다. 새 코드는 `useSelector`를 쓴다.
- `@tanstack/form-core` 1.33.6 `dist/esm/FormApi.d.ts`: `AnyFormApi`는 라이브러리가 내보내는 "어떤 폼이든" 타입이다.
- `@tanstack/form-core` 1.33.6 `src/utils.ts`의 `isGlobalFormValidationError`: 검증기 반환값에 `fields`가 있으면 `form`만 폼 오류(`errorMap.onSubmit`)로 간다.

## 완료 기준

- [x] 폼 제출 오류 표시가 `form-submit-error.tsx`에 한 번만 있다
- [x] 새 테스트가 고르는 값(`onSubmit`)을 바꾸거나 문자열 조건을 빼면 실패한다
- [x] CI의 web typecheck, `biome check`, `lint:deps`, web 전체 테스트 통과

## 대화 기록

> **사용자**: 그래 그럼 하던 작업을 계속하자 내가 크레딧 다 소진되면 너한테 멈추라고 할게
>
> **Claude**: 네, 18회차부터 다시 시작할게요. 멈추라고 하실 때까지 회차를 이어갈게요.

## 작업 로그

- 2026-12-12: 네 화면의 폼 제출 오류 표시를 `FormSubmitError`로 옮기고, 폼 오류와 필드 오류를 나눠 보는 단위 테스트를 더했다.
  검증: web tsc, `biome check`, `lint:deps`, web 전체 테스트 통과.
