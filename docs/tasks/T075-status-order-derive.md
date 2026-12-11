# T075 — 웹 상태 표시 순서를 공유 계약에서 파생

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/web/src/entities/task/status.ts`의 `STATUS_ORDER`가 `['todo', 'doing', 'done']`을
다시 적는다. 원본은 `packages/shared/src/task.ts`의 `TASK_STATUSES`다. 타입이
`readonly TaskStatus[]`라 상태가 빠지거나 겹치거나 순서가 바뀌어도 컴파일이 통과한다
([type-safety.md](../conventions/type-safety.md) "한 곳에 선언, 파생으로 사용" 위반,
T021 1번 항목).

## 작업 내용

`STATUS_ORDER`를 `TASK_STATUSES`로 초기화한다. 값과 순서가 같으므로 동작은 바뀌지 않는다.
공개 이름과 타입(`readonly TaskStatus[]`)은 그대로 두어 소비처(`task-detail-screen.tsx`,
`project-detail-screen.tsx`)는 수정하지 않는다. T021의 나머지 항목은 이 태스크 범위가 아니다.

## 완료 기준

- [x] `STATUS_ORDER`가 `TASK_STATUSES`에서 파생된다
- [x] `bun run typecheck` / `bun run check` / `bun run lint:deps` / `bun run test` 통과

## 대화 기록

> **사용자**: 4시간 간격으로 리팩토링을 두개씩 하자. 각 피알의 범위가 너무 커서는 안되며 큰 리팩토링을 할때에는 작업을 나누어서 각 피알이 작게 되도록 하자 피알은 그 리팩토링 목적이 각각 하나만 존재해야함
>
> **사용자**: 첫시작은 지금으로 하고 이 기준으로 루틴을 돌아

## 작업 로그

- 2026-12-11: `STATUS_ORDER`를 `TASK_STATUSES` 파생으로 교체. typecheck·check·lint:deps·test 통과.
