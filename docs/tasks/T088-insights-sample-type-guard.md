# T088 — 인사이트 완료율 캐스트를 표본 충분 타입 가드로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/modules/task/insights.ts`에서 그룹 완료율은 `rateOf`가 `number | null`로 만든다.
weakTime·weakWeekday 판정은 `row.plannedCount >= MIN_GROUP_SAMPLE`로 표본이 충분한 행만 거른 뒤,
그 행의 완료율을 `completionRate as number`로 6곳에서 단언했다. 표본이 충분하면 완료율이 null이
아니라는 사실이 타입에 드러나지 않고, 필터 조건과 떨어진 무검증 단언으로 남아 있었다.

## 작업 내용

- `rateOf` 바로 아래에 타입 가드 `hasEnoughSample`을 둔다. 표본이 `MIN_GROUP_SAMPLE` 이상이고
  완료율이 null이 아닌 행을 `T & { completionRate: number }`로 좁힌다.
- 제네릭 제약 `T extends { plannedCount: number; completionRate: number | null }`로 시간대·요일 행
  모두에 `.filter(hasEnoughSample)`를 그대로 쓴다.
- 시간대·요일 필터를 `.filter(hasEnoughSample)`로 바꾸고 `as number` 캐스트 6곳을 지운다.
- `completionRate !== null`은 실행 결과를 바꾸지 않는다. 표본이 1 이상이면 `rateOf`가 null을 내지 않는다.
- 범위 밖: stalled 필터(같은 표본 조건을 직접 적음)와 `parseIsoDate`의 캐스트는 그대로 둔다.

## 완료 기준

- [x] weakTime·weakWeekday 판정에 `completionRate as number` 캐스트가 없다
- [x] 요일 필터만 원래 조건으로 되돌리면 tsc 오류가 나서, 가드가 타입 근거임을 확인한다
- [x] `bun run typecheck`, `bun run check`, `bun run lint:deps` 통과
- [x] `insights.test.ts` 37개 통과

## 대화 기록

> **사용자**: 다음도 또 바로 해보자
>
> **Claude**: 다음 회차 설계를 시작했습니다.
>
> **Claude**: 첫 PR 후보는 T021 3번, `sql.ts update()`의 수동 매핑입니다. 두 번째 PR은 아키텍처가 파일이 겹치지 않는 구조 문제를 찾아 고릅니다. T001~T009의 옛 해시 9줄은 결정이 필요해 이번 회차에서는 뺐습니다.
>
> **Claude**: 설계가 와서 개발 세션 두 곳과 협의를 시작했습니다.
>
> - **T087:** `sql.ts update()`에서 필드를 하나하나 옮겨 적던 매핑을 타입이 강제하는 맵으로 바꿉니다. 필드가 추가됐는데 매핑을 빠뜨리면 컴파일 오류가 납니다. 이번에는 SQL 쪽만 바꾸고, 메모리 어댑터는 다음 단계에서 합니다.
> - **T088:** `insights.ts`의 `completionRate as number` 6곳을 타입 가드 하나로 바꿉니다. 이미 걸러낸 값이 null이 아니라는 사실을 타입으로 드러냅니다.
>
> **Claude**: 아키텍처 설계에 동의합니다. 되돌릴 수 있게 실험해서 확인했고, 저장소는 원래대로 돌려놓았습니다.
>
> **확인한 것 (main 34f5b7b)**
> - **캐스트 위치:** `as number` 6곳(253~256, 274~275줄)과 `rateOf`(85줄)는 설계에 적힌 대로입니다.
> - **실험:** 가드를 넣고 캐스트 6곳을 지우자 bff tsc 오류 0, biome 통과, `insights.test.ts` 37개가 모두 통과했습니다.
> - **가드가 실제로 필요한지:** 요일 필터만 원래대로 두면 tsc 오류가 2개 납니다. 가드가 타입 근거를 대신 제공한다는 뜻입니다.
>
> **구현 때 정할 세부 2가지**
> - **제네릭 제약:** `.filter(hasEnoughSample)`이 그대로 통하려면 다음처럼 제약이 필요합니다. `hasEnoughSample<T extends { plannedCount: number; completionRate: number | null }>(row: T): row is T & { completionRate: number }`
> - **위치:** null이 생기는 `rateOf` 바로 아래에 둡니다.
>
> **참고 1가지**
> - `completionRate !== null` 조건은 실행 결과를 바꾸지 않습니다. 표본이 5개 이상이면 완료율이 null일 수 없기 때문입니다. 이 조건은 타입 근거로만 쓰여서, 예외 분기를 새로 만드는 것이 아닙니다.
>
> 합의가 확인되면 구현하겠습니다.
>
> 덧붙임
> - stalled 필터(294줄)도 같은 표본 조건을 직접 적고 있어서, 나중에 이 가드를 재사용할 수 있습니다. 이번 범위 밖이라 넣지 않습니다.
>
> **Claude**: T087은 설계 합의가 끝나 구현을 시작했습니다.
>
> **Claude**: T088도 설계 합의가 끝나, 두 PR 모두 구현을 시작했습니다.

## 작업 로그

- 2026-12-11: `rateOf` 아래에 `hasEnoughSample` 가드를 두고 시간대·요일 필터에 썼다. 캐스트 6곳을 지웠고
  typecheck·check·lint:deps와 `insights.test.ts` 37개가 통과했다.
