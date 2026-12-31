# T396 — 동기화 범위로 업무를 읽는 규칙을 한 곳에 둔다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-31
- 완료: 2026-12-31

## 배경

"범위(`TaskScope`)마다 어떤 업무를 읽는가"가 두 저장소에 따로 있었다. SQL은 빈 목록에서 시작해 아는 종류만 채웠다
(main 97461f5, `apps/bff/src/modules/task/adapters/sql/sync-reader.ts:39`).

```ts
let tasks: Task[] = [];
if (scope.kind === 'range') tasks = await store.listRange({ userId, ...scope });
if (scope.kind === 'project') tasks = await store.listByProject({ userId, projectId: scope.projectId });
if (scope.kind === 'task') { … }
```

범위의 종류를 더하고 여기를 빠뜨리면 이 파일은 컴파일되고 빈 목록을 답한다. 웹은 스냅샷을 물은 범위의 전부로 보고 답에 없는 업무를 화면에서 뺀다
(`apps/web/src/entities/task/source-rows.ts`의 `applySnapshots`). 그래서 오류가 아니라 사라진 업무로 나타난다.

포트의 `range(input)`도 `snapshot({ scope: { kind: 'range' } })`과 같은 일을 두 저장소에서 한 번 더 구현하고 있었다.

## 작업 내용

목적 하나: **범위마다 어떤 업무를 읽는지를 `tasksInScope` 하나에 적고, 종류를 빠뜨리면 컴파일이 실패하게 한다.**

- `adapters/tasks-in-scope.ts`: `switch (scope.kind)`로 읽는다. 받는 것은 `TaskStore`의 읽기 셋(`listRange`, `listByProject`, `findById`)이라 두 저장소의 것을 그대로 넘긴다.
- 두 `sync-reader.ts`의 `snapshot`이 그것을 부른다. 업무와 커서를 같은 때의 것으로 묶는 방법은 저장소에 남는다. SQL은 한 트랜잭션에서 읽고, 메모리는 세 읽기를 같은 턴에 시작한다.
- 메모리 저장소의 테스트 표도 SQL 쪽처럼 `Record<TaskScope['kind'], Read>`로 적는다. 종류를 더하고 이 표에 빠뜨리면 컴파일이 실패한다.
- `TaskSyncReader.range`를 포트와 두 저장소에서 지운다. API의 `task.range`는 그대로 있고 `snapshot`을 부른다.

`switch`가 종류를 다 다루지 않으면 반환 타입에 `undefined`가 없어 TS2366이 난다. TypeScript 문서는 `never`로 확인하는 방법을 든다
([Exhaustiveness checking](https://www.typescriptlang.org/docs/handbook/2/narrowing.html#exhaustiveness-checking)). 여기서는 반환 타입만으로 같은 확인이 되고,
웹의 `entities/task/scope.ts`도 같은 방법을 쓴다.

### 기각한 대안

| 방법 | 까닭 |
| --- | --- |
| SQL만 `switch`로 고치기 | 규칙이 여전히 두 벌이다 |
| `never`로 확인하는 도우미 | 반환 타입만으로 이미 막힌다 |
| API의 `task.range`도 지우기 | 웹은 부르지 않지만 네이티브가 쓸 수 있는 공개 계약이다 |

## 확인한 것

작업 환경에 의존성이 없어 CI 임시 커밋으로 재고 되돌렸다. main은 97461f5다.

**종류를 더하고 읽기를 빠뜨렸을 때**([실행](https://github.com/load28/tooday/actions/runs/52937115171)의 `kind`). `TaskScope`에 `{ kind: 'unfinished' }`만 더했다.

| 컴파일러가 가리키는 BFF의 코드 | main | T396 |
| --- | --- | --- |
| 메모리 저장소 | `memory/sync-reader.ts` | `tasks-in-scope.ts` |
| SQL 저장소 | 없음 | `tasks-in-scope.ts` |
| SQL 저장소의 테스트 표 | `sql/sync-reader.test.ts` | 같음 |
| 메모리 저장소의 테스트 표 | 없음 | `memory/sync-reader.test.ts` |

마지막 줄은 리뷰에서 더한 것이라 이 실행에 없다. 표와 그 타입만 떼어 로컬의 TypeScript 6.0.3으로 봤고, 종류를 더하면 TS2741이 난다.

main에서도 SQL 저장소의 테스트 표는 종류가 빠졌다고 알려 준다. 다만 표에 읽기 한 줄을 적으면 풀리고, 저장소가 빈 목록을 답하는 것은 가리키지 않는다. 컴파일 오류를 무시하고 main을 돌리면
업무가 하나 있어도 두 저장소 모두 `tasks: []`를 답했다. 웹이 가리키는 곳은 main과 T396이 같다.

**main과 답이 같은가**([실행](https://github.com/load28/tooday/actions/runs/52938237725)). PostgreSQL 16의 같은 데이터(업무 약 2만 4천 개, `vacuum analyze` 뒤)에 main의 앱과 고친 앱으로 같은 요청 123개를
차례로 보냈다. `task.range`와 `task.snapshot`의 네 종류, 남의 것, 없는 것, 지운 것, 거꾸로 된 기간, 모르는 종류가 들어 있다.

| 견준 것 | 다른 것 |
| --- | --- |
| 답의 상태와 본문(업무의 순서 포함) 123개 | 0 |
| 나간 SQL 문장, 값, 차례 845개 | 0 |
| 조회의 실행 계획(`explain (costs off)`) 605개 | 0 |
| 메모리 저장소의 답 123개 | 0 |

**테스트와 변이.** BFF 테스트 2,039개(건너뜀 0), typecheck, lint:deps, biome가 통과한다. 틀리게 고친 열다섯을 테스트가 모두 잡는다(첫 실행의 `mut`).

- 읽는 규칙: 기간을 안 읽음, 기간의 끝을 시작으로, 시작을 끝으로, 프로젝트를 안 읽음, 프로젝트를 기간으로 읽음, 업무 하나를 안 읽음, 없는 업무를 `null`로 담음, `projects`가 업무까지 읽음
- `task.range`: 프로젝트만 읽음, 첫날만 읽음
- 저장소: 메모리만 업무를 안 읽음, SQL만 안 읽음, 메모리의 커서나 프로젝트를 나중에 읽음, SQL이 업무를 스냅샷 밖에서 읽음

지운 테스트 케이스는 둘이다. 두 저장소의 `range`를 한 스냅샷 표에서 읽던 줄로, 남은 `snapshot(range)`와 같은 읽기다.

## 대가와 한계

- 사용자에게 보이는 것은 달라지지 않는다. 막는 것은 종류를 더할 때의 빠뜨림이다.
- `switch`에 `default`를 두면 이 확인은 사라진다. 막는 규칙은 따로 두지 않았다.
- 한 저장소만 어떤 범위를 다른 방법으로 읽어야 하면 이 함수를 나눠야 한다. 지금은 둘이 같은 읽기를 부른다.

## 완료 기준

- [x] 범위의 종류를 더하면 `tasks-in-scope.ts`에서 컴파일이 실패한다
- [x] `TaskSyncReader`에 `range`가 없고, `task.range`의 답을 보는 기존 테스트가 그대로 통과한다
- [x] 두 저장소의 답과 나가는 SQL이 main과 같다
- [x] 변이
- [x] typecheck / BFF 테스트 / lint:deps / biome

## 대화 기록

> **사용자**(2026-12-31): 한회차 더해

> **Claude(코디네이터, 설계 전달)**: load28/tooday 개선 회차 122의 개발 세션입니다. 맡은 것은 T396 하나입니다: 동기화 범위마다 어떤 업무를 읽는지가 SQL과 메모리 저장소에 따로 있어, 범위의 종류를 더하고 SQL 쪽을 빠뜨려도 컴파일되고 빈 목록을 답하는 문제. 읽는 규칙을 함수 하나(tasksInScope)로 모으는 설계입니다.
>
> [중략]
>
> - 동작은 바뀌지 않아야 합니다. 범위마다 두 저장소의 답(순서 포함)과 나가는 SQL 문장·횟수·계획이 main과 같은지 PostgreSQL에서 비교합니다.
> - 저장소의 range 메서드를 지우면서 API의 task.range와 그것을 쓰는 곳이 그대로인지 확인합니다.
> - 읽기 쉬워졌는지도 봅니다. 함수를 거쳐 읽는 단계가 늘어 오히려 어려워지면 이견을 주세요.
>
> [중략]

> **Claude(개발)**: T396 설계에 동의하고, 이어서 구현합니다.
>
> 최신 main(97461f5)에서 읽어 보니 설계대로 SQL 저장소는 `if`만 나열되어 있어, 모르는 종류가 오면 빈 목록을 그대로 답합니다. 함수를 거치는 단계는 하나 늘지만 저장소마다 있던 분기와 `range` 메서드가 없어져 읽을 곳은 줄어든다고 봅니다.
>
> [중략]

## 작업 로그

- 2026-12-31: 설계의 시안을 받아 구현했다. 종류를 더한 재현, main과의 비교, 변이를 CI의 임시 커밋으로 돌린 뒤 되돌렸다.
- 2026-12-31: 리뷰의 제안을 받아 메모리 저장소의 테스트 표에 종류마다 읽기를 적게 했다. 테스트 케이스의 이름과 수는 그대로다.
