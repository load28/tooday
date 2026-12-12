# T121 — 새 태스크 화면의 폼 값 구독을 useSelector로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-12
- 완료: 2026-12-12

## 배경

`apps/web/src/features/tasks/new-task-screen.tsx`(98~100행)가 폼 값 세 개(`projectId`·`startAt`·`durationMin`)를
`useStore(form.store, …)`로 구독한다. 같은 폼 스토어를 읽는 `shared/form-submit-error.tsx`(T119)와
아톰을 읽는 `entities/task/context.tsx`는 `useSelector`를 쓴다.

`@tanstack/react-store` 0.11.4에서 `useStore`는 `useSelector`의 deprecated 별칭이다.
`dist/useStore.d.ts`에 ``@deprecated Use `useSelector` instead.``로 적혀 있고, 본문은
`(source, selector, compare) => useSelector(source, selector, { compare })` 한 줄이다.
`@tanstack/react-form` 1.33.6은 이 패키지의 `useSelector`·`useStore`를 그대로 다시 내보낸다(`dist/esm/index.d.ts`).
같은 일을 두 이름으로 하고 있고, 한쪽은 다음 메이저에서 빠질 수 있는 이름이다.

## 작업 내용

- import를 `import { revalidateLogic, useForm, useSelector } from '@tanstack/react-form';`로 바꾼다.
- 98~100행의 `useStore(form.store, …)` 세 줄을 `useSelector(form.store, …)`로 바꾼다. 셀렉터와 `?? null`은 그대로 둔다.

건드리지 않는 것:

- 세 줄을 하나의 객체 셀렉터로 묶는 일. 그러면 매번 새 객체가 나와 기본 비교(`===`)로는 리렌더가 늘어
  `compare`를 따로 넘겨야 한다. 지금처럼 값마다 구독하는 편이 단순하다.
- 제출 버튼의 `form.Subscribe`. 렌더 프롭 구독이라 다른 일을 한다.

바뀌지 않는 것:

- `useStore`가 `compare` 없이 `useSelector`를 부르므로 비교는 둘 다 기본값 `a === b`다.
  구독·스냅샷·셀렉터가 같아 렌더 결과와 리렌더 시점이 같다.
- 같은 패키지에서 import 하므로 `lint:deps` 규칙 안이다.

근거:

- `@tanstack/react-store` 0.11.4 `dist/useStore.js`·`dist/useStore.d.ts`(deprecated 별칭), `dist/useSelector.js`(`options?.compare ?? defaultCompare`).
- `@tanstack/react-form` 1.33.6 `dist/esm/index.d.ts`의 `export { useSelector, useStore } from '@tanstack/react-store'`.

## 완료 기준

- [x] web 코드에 `useStore` 호출이 없다
- [x] CI의 web typecheck, `biome check`, `lint:deps`, web 전체 테스트 통과

## 대화 기록

> **사용자**: 그래 그럼 하던 작업을 계속하자 내가 크레딧 다 소진되면 너한테 멈추라고 할게
>
> **Claude**: 네, 18회차부터 다시 시작할게요. 멈추라고 하실 때까지 회차를 이어갈게요.

## 작업 로그

- 2026-12-12: 새 태스크 화면의 폼 값 구독 세 줄을 deprecated 별칭 `useStore`에서 `useSelector`로 바꿨다.
  검증: web tsc, `biome check`, `lint:deps`, web 전체 테스트 통과.
