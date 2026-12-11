# T100 — 폼 기본값을 캐스트 대신 타입 선언으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/web/src/features/tasks/new-task-screen.tsx`의 `useForm` 기본값은 `{ ... } as TaskFormValues`,
`apps/web/src/features/projects/new-project-sheet.tsx`의 기본값은 `{ name: '', color: 'blue' } as ProjectFormValues`였다.
`as`는 값이 타입과 맞는지 검사하지 않는다. 예를 들어 새 태스크 기본값에서 `startAt` 줄을 지워도 tsc는
`DEFAULT_START`가 쓰이지 않는다는 경고만 내고, 필드가 빠진 것은 잡지 못한다.

## 작업 내용

- `new-task-screen.tsx`: 기본값이 `now`에 의존하므로 컴포넌트 안에 `const defaultValues: TaskFormValues = { ... }`로
  선언하고 `useForm({ defaultValues, ... })`로 넘긴다.
- `new-project-sheet.tsx`: `ProjectFormValues` 타입 아래에 모듈 상수
  `const DEFAULT_VALUES: ProjectFormValues = { name: '', color: 'blue' };`를 두고 `defaultValues: DEFAULT_VALUES`로 넘긴다.

바뀌지 않는 것:

- 기본값의 내용과 폼 동작이 같다. new-task는 지금처럼 매 렌더 기본값 객체를 만들고, new-project는 모듈 상수를 넘긴다.
- `@tanstack/form-core` 1.33.6의 `FormApi.update`는 `defaultValues`를 `evaluate`(깊은 비교)로 비교하므로
  객체를 변수로 옮겨도 동작이 같다.
- 스키마 `v.object({ ...entries })` 복제(T023 항목)는 이 태스크 범위 밖이다.

근거:

- TanStack Form 문서 Philosophy "Generics are grim": 기본값을 `const defaultPerson: Person`처럼 타입 선언한 값으로 넘긴다.
  https://tanstack.com/form/latest/docs/philosophy
- TanStack Form 문서 Basic Concepts, Form Options: `const defaultUser: User`.
  https://tanstack.com/form/latest/docs/framework/react/guides/basic-concepts
- 이 저장소의 [type-safety.md](../conventions/type-safety.md).

## 완료 기준

- [x] 두 파일에 `as TaskFormValues`, `as ProjectFormValues`가 없다
- [x] web `tsc --noEmit` 0 오류, `vitest`(19개 파일, 141개), `biome check`, `lint:deps` 통과
- [x] 새 태스크 기본값에서 `startAt`을 빼면 tsc가 TS2741로 실패한다

## 대화 기록

> **Claude**: 주간 사용량은 15%라 30%보다 낮아요. 새 아키텍처 세션으로 11회차를 시작할게요.
>
> **Claude**: 11회차 설계가 나왔고, 개발 세션 두 개를 새로 띄웠어요.
>
> - **T100 (web):** 새 태스크·새 프로젝트 폼의 기본값에 붙은 `as` 캐스트를 지우고, 타입을 선언한 상수로 바꿔요. 필드를 빠뜨리면 컴파일 단계에서 바로 잡혀요.
> - **T101 (bff):** 태스크 라우터 세 곳에서 반복되던 "프로젝트 조회 후 없으면 PROJECT_NOT_FOUND" 코드를 `requireProject` 헬퍼 하나로 모아요. 남의 프로젝트에 접근하는 경우의 테스트도 더해요.

## 작업 로그

- 2026-12-11: 두 폼의 기본값 캐스트를 타입 선언한 값으로 바꿨다. 검증: web tsc 0 오류, vitest 141개 통과,
  `biome check`, `lint:deps` 통과. `startAt` 줄을 지우면 TS2741로 실패하는 것을 확인하고 되돌렸다.
- 2026-12-11: 리뷰 합의에 따라 "바뀌지 않는 것" 첫 항목을 new-project가 모듈 상수를 넘기는 사실에 맞게 고쳤다.
