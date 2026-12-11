# T106 — 메모리 태스크 어댑터의 날짜·시작시각 정렬을 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/modules/task/adapters/memory.ts`의 `listRange`, `listByProject`, `listOverdue` 세 곳이 같은 비교식
`a.date.localeCompare(b.date) || a.startAt.localeCompare(b.startAt)`을 각자 인라인으로 쓴다. `listOverdue`는 그 뒤에
`a.id.localeCompare(b.id)`를 더 붙인다.

이 비교식은 SQL 어댑터(`sql.ts`)의 `.orderBy('date').orderBy('start_at')`을 메모리에서 흉내 내는 규칙이다. SQL도
`listOverdue`에만 `.orderBy('id')`가 더 있다. 한 규칙이 세 벌로 흩어져 있어, 한 곳만 바뀌면 두 어댑터의 정렬이 어긋날 수 있다.
같은 파일의 다른 정렬은 이미 `byPosition`, `bySyncSeq` 같은 이름 붙은 비교 함수를 쓴다.

지금 테스트는 날짜와 시작시각이 같은 행끼리의 순서를 확인하지 않는다. 그래서 `listOverdue`의 id 비교를 빼는 변경은 지금 테스트가 잡지
못한다. 날짜·시작시각 비교를 빼거나 순서를 바꾸는 변경은 기존 테스트가 잡는다.

## 작업 내용

- `bySyncSeq` 바로 아래에 `byDateAndStartAt(a, b)`를 둔다. 본문은 지금 비교식 그대로이고 `localeCompare`도 그대로 쓴다.
- `listRange`와 `listByProject`는 `.sort(byDateAndStartAt)`로 바꾼다.
- `listOverdue`는 `.sort((a, b) => byDateAndStartAt(a, b) || a.id.localeCompare(b.id))`로 바꾼다.
- `adapters.test.ts`에 두 구현(memory, sql) 공통 테스트 1건을 더한다. 날짜·시작시각이 같은 두 태스크를 큰 id부터 만들고,
  `listOverdue`가 id 오름차순으로 돌려주는지 본다.

바뀌지 않는 것:

- id 비교는 공통 함수에 넣지 않는다. SQL에서 id로 정렬하는 곳은 `listOverdue`뿐이라, 다른 두 곳에 넣으면 메모리 어댑터의
  같은 시각 행 순서가 SQL과 다르게 바뀐다.
- 세 메서드의 정렬 결과는 전과 같다.

근거:

- PostgreSQL 18 문서 7.5 Sorting Rows: 정렬 식이 여럿이면 앞 식으로 같은 행을 뒤 식으로 정렬한다. ORDER BY가 없으면 순서는
  정해지지 않는다. https://www.postgresql.org/docs/18/queries-order.html
- MDN `Array.prototype.sort()`: 비교 함수의 음수·양수·0으로 순서를 정하고, ES2019부터 안정 정렬이다. 비교 함수를 이름으로
  넘겨도 인라인과 결과가 같다. https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/sort

## 완료 기준

- [x] 날짜·시작시각 비교식이 `memory.ts`에 한 번만 있다
- [x] 새 테스트가 바꾸기 전 `memory.ts`에서도 통과한다 (아키텍처 설계에서 확인)
- [x] CI의 bff typecheck, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **Claude**: 주간 사용량이 21%라 14회차를 시작할게요. 5시간 사용량은 82%예요. 오늘 19:50에 초기화되는데, 그전에 한도에 닿으면 작업이 잠시 멈출 수 있어요.
>
> **Claude**: 14회차 아키텍처 세션이 T106, T107 설계를 시작했어요. 설계가 오면 개발 세션을 새로 띄울게요.
>
> **Claude**: 14회차 설계가 나왔고, 개발 세션 두 개를 새로 띄웠어요.
>
> - **T106 (bff):** 메모리 태스크 어댑터 세 곳의 "날짜 → 시작시각" 정렬 비교식을 `byDateAndStartAt` 하나로 모아요. SQL 정렬과 짝을 맞추는 규칙이 한 곳에 있게 돼요.
> - **T107 (bff):** 여섯 곳에 흩어진 이메일 정규화(공백 제거 + 소문자)를 `normalizeEmail` 하나로 모아요. 계정 조회, 중복 확인, 해시, 레이트 리밋이 같은 규칙을 쓰게 돼요.
>
> **Claude**: 설계에 그대로 동의합니다. 바로 구현합니다.

## 작업 로그

- 2026-12-11: `byDateAndStartAt`으로 세 정렬의 날짜·시작시각 비교를 모으고, `listOverdue`의 id 오름차순 테스트를 두 구현에
  더했다. 이 작업 환경에는 의존성이 설치돼 있지 않아 tsc, `biome check`, `lint:deps`, bff 테스트는 PR CI로 검증했다.
  아키텍처 설계 단계에서 같은 변경을 적용해 bff tsc 0, biome 통과를 확인했고, 변이 4종(id 비교 제거, id 내림차순,
  startAt 비교 제거, 날짜·시각 순서 뒤바꿈)이 모두 테스트에 잡히는 것을 확인했다.
