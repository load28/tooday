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
>
> **사용자**: 머지까지 해야됨 다만 피알마다 다른 에이전트가 리뷰를 해야함 리뷰와 개발 원칙은 문제는 언제나 구조적으로 해결해야함 임시적으로 해결이 아닌 구조적 근본적해결을 해야하고 예외 케이스를 추가하는 형태가 아님 그리고 함수형이되 사람이 읽기에 너무 과하지않아야하며 인지부하를 고려해야함 에이전트가 코드를 고치고 수정하고 읽지만 언제나 중간에 사람이 개입해서 직접 보았을때 파악이 가능하도록 사람을 고려해서 코드가 작성되어야함 에이전트만 코드를 읽는것이 아닌 사람이 이해하는것도 필요함. 이건 절대적이며 불변적임 이것들을 개발과 리뷰에 반영하자 그리고 리뷰가 통거ㅏ하면 자동머지까지하자

## 작업 로그

- 2026-12-11: `STATUS_ORDER`를 `TASK_STATUSES` 파생으로 교체. typecheck·check·lint:deps·test 통과.
- 2026-12-11: 별도 에이전트 리뷰 통과. 대화 기록에 리뷰·머지 원칙을 정한 사용자 발화를 추가.
