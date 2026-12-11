# T078 — 주간 조회 범위의 반환 타입을 공유 계약 TaskRangeRequest로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/web/src/features/today/week.ts`의 `weekRange()`는 task.range 조회 입력을 만드는 함수인데,
반환 타입을 `{ from: string; to: string }`로 직접 다시 적는다. 원본 계약은
`packages/shared/src/task.ts`의 `TaskRangeRequest`이고, `TaskScope`의 `range` 변형도 같은
`taskRangeEntries`에서 만들어진다. 계약에 필드가 추가되거나 바뀌어도 이 함수의 선언은 따라가지
않는다([type-safety.md](../conventions/type-safety.md) "한 곳에 선언, 파생으로 사용" 위반,
T021 4번 항목의 남은 지점).

## 작업 내용

`weekRange()`의 반환 타입을 `TaskRangeRequest`로 바꾼다. 반환 값과 소비처(`today-screen.tsx`,
`routes/_app/_tabs/today/route.tsx`)는 그대로다. 타입 선언만 바뀌므로 런타임 동작은 같다.
T021의 나머지 항목과 BFF `insights.ts`의 집계 창 타입(요청 계약이 아니라 내부 계산 값)은 이
태스크 범위가 아니다.

## 완료 기준

- [x] `weekRange()`가 `TaskRangeRequest`를 반환 타입으로 쓴다
- [x] `bun run typecheck` / `bun run check` / `bun run lint:deps` / 테스트 통과

## 대화 기록

> **사용자**: 4시간 간격으로 리팩토링을 두개씩 하자. 각 피알의 범위가 너무 커서는 안되며 큰 리팩토링을 할때에는 작업을 나누어서 각 피알이 작게 되도록 하자 피알은 그 리팩토링 목적이 각각 하나만 존재해야함
>
> **사용자**: 머지까지 해야됨 다만 피알마다 다른 에이전트가 리뷰를 해야함 리뷰와 개발 원칙은 문제는 언제나 구조적으로 해결해야함 임시적으로 해결이 아닌 구조적 근본적해결을 해야하고 예외 케이스를 추가하는 형태가 아님 그리고 함수형이되 사람이 읽기에 너무 과하지않아야하며 인지부하를 고려해야함 에이전트가 코드를 고치고 수정하고 읽지만 언제나 중간에 사람이 개입해서 직접 보았을때 파악이 가능하도록 사람을 고려해서 코드가 작성되어야함 에이전트만 코드를 읽는것이 아닌 사람이 이해하는것도 필요함. 이건 절대적이며 불변적임 이것들을 개발과 리뷰에 반영하자 그리고 리뷰가 통거ㅏ하면 자동머지까지하자
>
> **사용자**: 리뷰는 반드시 피알코멘트로 결과와 과정을 달아야함
>
> **사용자**: 다음 작업도 이번엔 바로 진행해보자

## 작업 로그

- 2026-12-11: `weekRange()` 반환 타입을 `TaskRangeRequest`로 교체. typecheck·check·lint:deps·테스트(web 141 pass) 통과.
- 2026-12-11: 리뷰 필수 변경 반영 — 인덱스 표에 T078 행 추가.
