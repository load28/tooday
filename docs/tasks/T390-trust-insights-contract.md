# T390 — 인사이트 화면이 계약이 정한 값을 다시 의심하지 않고, 요일을 일곱 값으로 적는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-31
- 완료: 2026-12-31

## 배경

인사이트 응답의 계약(`packages/shared/src/insights.ts`의 `taskInsightsResponseSchema`)은 배열이 늘 있고, 비율은 0에서 1, 요일은 0에서 6이라고 정한다. 화면의 코드는 그것을 다시 의심했다(main ba4a87c, `apps/web/src/features/insights/`).

| 자리 | 전의 코드 | 읽는 사람이 묻게 되는 것 |
| --- | --- | --- |
| 차트, 진단, 밀린 일 | `(data.byWeekday ?? [])` 같은 것 여덟 곳 | 이 배열이 없을 때가 있나? 그러면 `data.summary`는 왜 그냥 쓰나? |
| `weekdayKey` | `WEEKDAY_KEYS[((Math.trunc(weekday) % 7) + 7) % 7] ?? 'mon'` | 음수나 소수 요일이 오나? |
| `toPercent` | 0에서 100으로 자르기 | 비율이 1을 넘나? |
| `insights-view.tsx` | `window.matchMedia?.(…)`, `section.scrollIntoView?.(…)` | 어느 브라우저에 없나? (테스트의 jsdom에 없었다) |
| 밀린 일의 줄 | `project`와 `showDot`을 함께 넘김 | 둘이 다를 때가 있나? (`showDot`은 `project`가 있는지와 같다) |

그럴 일이 없다는 답을 얻으려면 계약과 BFF까지 읽어야 한다. 계약에서 이 배열을 없을 수 있게 바꿔도, `?? []`가 붙은 자리에는 컴파일 오류가 나지 않는다.

### 계약을 지키는 곳

실행 중에 응답을 검사하는 곳은 없다.

- **BFF:** `task.insights`의 반환 타입과 `analyzeTaskPatterns`의 타입이 모양을 지킨다. tRPC의 출력 검사(`.output`)는 쓰지 않는다. 비율의 범위는 타입에 없고, 완료한 수를 전체 수로 나누는 계산(`rateOf`)에서 나온다. `insights.test.ts`와 `task-insights.test.ts`가 결과를 스키마로 확인한다.
- **웹:** tRPC에서 받은 타입을 믿고, 받은 값을 검사하지 않는다.

배포 중 옛 웹과 새 BFF, 새 웹과 옛 BFF가 섞여도 오가는 값은 전과 같다. 바뀌는 것은 요일의 타입뿐이다.

## 작업 내용

목적 하나: 인사이트 화면을 계약만 보고 읽을 수 있게 한다. 화면, 문구, 요청은 그대로다.

- **`packages/shared/src/insights.ts`:** `WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const`를 두고 요일을 `v.picklist(WEEKDAYS)`로 적는다. 바로 아래 `TIME_BUCKETS`와 같은 모양이다. 받아들이는 값은 전과 같고, 타입이 `number`에서 `Weekday`로 좁아진다.
- **BFF `insights.ts`:** `Array.from({ length: 7 }, …)`을 `WEEKDAYS.map(…)`으로 바꾼다.
- **웹:** 표의 코드를 지운다. `weekdayKey`는 `weekdayLabel(t, weekday, 'short' | 'long')`이 되어 `timeBucketLabel`과 짝이 된다. `showDot`을 없애고 `project`가 있으면 점을 그린다. 새 `as` 단언은 상수 배열의 `as const` 하나다.
- **테스트:** jsdom에 없는 것은 테스트가 채운다. 모션 줄이기 설정, 옮겨 간 포커스, 프로젝트 점의 색, 이름 없는 프로젝트의 점을 새로 확인한다.
- **`docs/conventions/type-safety.md`:** 원칙 하나를 더한다.

정말 없을 수 있는 값의 처리는 둔다: 표본이 없는 완료율(`null`), 프로젝트 없는 업무, 지표 창에 없는 프로젝트, 이름이나 색이 없는 프로젝트, 받기 전의 `data`.

### 근거

- 계약을 한 곳에 선언하고 나머지는 파생한다. 허용값이 정해진 곳은 리터럴 유니온으로 둔다([type-safety.md](../conventions/type-safety.md)).
- 타입으로 볼 때 필요 없는 `??`와 `?.`를 결함으로 보는 규칙이 있다: [typescript-eslint no-unnecessary-condition](https://typescript-eslint.io/rules/no-unnecessary-condition/).

### 기각한 대안

| 방법 | 까닭 |
| --- | --- |
| 응답을 웹에서 스키마로 다시 검사하기 | 의심하는 자리를 하나 더 만들고, 요청마다 비용이 든다 |
| Biome `noUnnecessaryConditions`로 잠그기 | 재 봤다. 이 화면의 `?? []`를 하나도 잡지 못한다([52884885833](https://github.com/load28/tooday/actions/runs/52884885833)) |
| 요일은 `number`로 두고 `?? 'mon'`만 남기기 | 틀린 요일을 월요일이라고 보이는 코드가 남는다 |
| 차트 넷을 파일로 나누기 | 목적이 다르다 |

## 확인한 것

CI의 임시 커밋으로 main ba4a87c와 견주고 되돌렸다([화면, BFF, 변이](https://github.com/load28/tooday/actions/runs/52888840076), [점의 색과 이름](https://github.com/load28/tooday/actions/runs/52889360076)).

- **화면:** 자료가 하나도 없는 응답(7일, 28일), 만들어 둔 자료 5개, 계약에 맞는 무작위 자료 400개를 jsdom에 그렸다. 407개 모두 HTML이 main과 같다(자동으로 붙는 id는 빼고 견줬다. 서로 다른 화면은 144가지).
- **BFF:** 무작위 업무 3,000벌(둘은 업무가 없음)을 집계한 JSON이 main과 같다.
- **변이:** 한 군데씩 틀리게 고친 27가지를 인사이트 테스트와 타입 검사로 모두 잡는다. 여섯은 타입 검사만 잡는다: 요일을 다시 `number`로 두기, 계약에서 배열 다섯(`daily`, `byTimeBucket`, `byWeekday`, `insights`, `overdue.tasks`)을 하나씩 없을 수 있게 바꾸기.
- 웹 전체 1,015개, BFF의 업무 테스트 231개, 타입 검사, 의존 규칙, Biome이 통과했다.

## 대가와 한계

계약을 어긴 응답이 오면 전보다 크게 드러난다. 어긴 값을 하나씩 넣어 main과 견줬다.

| 어긴 값 | 전 | 후 |
| --- | --- | --- |
| `daily`, `byTimeBucket`, `byWeekday`, `byProject`, `insights` 가운데 하나가 없음 | 그 부분만 비거나 빠진다 | 그리다가 오류가 나 화면이 뜨지 않는다 |
| `summary`, `period`, `overdue`, `overdue.tasks`가 없음 | 그리다가 오류가 난다 | 같다 |
| 요일이 7, -1, 1.5 | 월, 일, 화로 보인다 | 이름이 비고, 화면 읽기 프로그램의 이름에 `undefined`가 들어간다 |
| 비율이 1.2, -0.2 | 100%, 0%로 보인다 | 120%, -20%로 보인다 |

- 웹의 제품 코드는 15줄 줄고, `packages/shared`는 17줄 는다. 그 가운데 15줄은 이름이 늘어 여러 줄로 나뉜 `index.ts`의 내보내기다.
- 새로 붙는 `?? []`를 막는 검사는 없다. 규약과 리뷰로 본다.

## 완료 기준

- [x] 배경의 표에 적은 자리에 의심하는 코드가 없다
- [x] 자료가 없는 계정을 포함해 화면의 HTML이 main과 같다
- [x] 변이 / 웹 전체 테스트 / BFF 업무 테스트 / typecheck / lint:deps / biome
- [x] `type-safety.md`에 원칙을 적었다

## 대화 기록

> **사용자**(2026-12-23): 회차에 4개를 수향하도록하고 3,4번같은 내용도 골고르 포함시키도록하자 지금은 너무 편향됨
>
> **사용자**(2026-12-31): 2개 회차 더 진행하자.

> **Claude(개발)**: 설계에 동의하고 바로 구현합니다.
>
> - **형식이 보장되는 곳:** 실행 중에 검사하는 곳은 없습니다. BFF의 `task.insights`는 반환 타입과 테스트의 `v.parse`로 지키고, tRPC 출력 검사는 없습니다. 웹도 타입만 받습니다. 요일(0~6)과 비율(0~1)의 범위는 BFF의 계산식이 지킵니다.
> - **배포 중 섞임:** 보내는 값은 전후가 같습니다. 바뀌는 것은 요일의 타입뿐이라, 이 변경으로 새 오류 화면이 생기지 않습니다.
> - **대가의 범위:** 설계는 오류 화면만 적었는데, 요일이 0~6 밖이면 이름이 비고 비율이 0~1 밖이면 그 숫자가 그대로 보입니다. 값을 어겨 가며 main과 견줘 재고, 결과대로 적겠습니다.
> - **테스트 보강:** 이름 없는 프로젝트의 점이 그대로 남는지도 테스트에 넣겠습니다. 시안은 점이 없는 쪽만 봅니다.

## 작업 로그

- 2026-12-31: 의심하는 코드를 지우고 `WEEKDAYS`와 `Weekday`를 계약에 두었다. 화면과 BFF의 결과 비교, 변이, 어긴 값, 웹 전체 테스트를 CI의 임시 커밋으로 확인한 뒤 되돌렸다. 처음에는 밀린 일의 점이 프로젝트 색을 쓰지 않아도 통과해, 색을 견주는 단언을 더했다.
