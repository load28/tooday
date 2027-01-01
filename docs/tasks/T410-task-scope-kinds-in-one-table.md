# T410 — 업무 범위 종류의 뜻을 종류마다 한 곳에 둔다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-01
- 완료: 2027-01-01

## 배경

웹이 업무를 받아 두는 범위(`TaskScope`, `packages/shared/src/sync.ts`)는 range·task·project·projects 네 종류다. 한 종류의 뜻이
main(b7fba93)에서는 두 파일의 네 함수에 흩어져 있었다.

| 함수 | 파일 | 하는 일 |
| --- | --- | --- |
| `scopeKey` | `entities/task/scope.ts` | 캐시 키 (`task-view:…` 컬렉션 id에 들어감) |
| `matchesScope` | `entities/task/scope.ts` | 메모리의 행이 범위에 드는가 (`covers`, `source-rows`, 테스트의 가짜 서버) |
| `taskQuery` | `entities/task/queries.ts` | 화면 조회의 `where` |
| `scopeFromSubset` | `entities/task/scope.ts` | TanStack DB가 `loadSubset`에 넘긴 `where`를 다시 범위로 읽음 |

- `taskQuery`가 만드는 조건과 `scopeFromSubset`이 읽는 조건은 한 쌍인데 파일이 달랐다. `scopeFromSubset`은 `if`를 차례로 두어,
  종류를 더하고 읽기를 빠뜨려도 컴파일되고 화면을 열 때에야 "Task 조회에는 … 필요합니다"로 알 수 있었다.
- `matchesScope`(메모리 판정)와 `taskQuery`의 조건(조회 판정)은 같은 뜻의 두 표현이다. 둘이 어긋나면 받아 둔 범위의 판정과 화면에 보이는
  행이 달라진다. 이 둘을 함께 보는 테스트가 없었고, 테스트의 가짜 서버는 `matchesScope`로 답해 어긋남이 가려질 수 있었다.

## 작업 내용

목적 하나: **범위 종류마다 키, 메모리 판정, 조회 조건, 되읽기를 한 표에 두고, 종류를 빠뜨리면 컴파일이 실패하게 한다.** 동작은 바꾸지 않는다.

- `scope.ts`의 `TASK_SCOPE_KINDS`가 종류마다 `key`, `matches`, `lookup`(`where`와 `read`)을 나란히 적는다. 조회가 없는 종류(projects)는
  `lookup: null`이다. 표는 `satisfies ScopeKindRules<TaskScope>`로 검사해, `TaskScope`에 종류가 늘면 그 종류를 적기 전에는 타입 검사가 실패한다.
- `taskQuery`가 받는 범위 타입(`QueriedScope`)은 표에서 `lookup`이 `null`이 아닌 종류로 뽑는다. main의 `Exclude<TaskScope, { kind: 'projects' }>`와
  같은 꼴이다. `taskQuery`는 정렬만 두고 조건은 `scopeWhere`로 표에서 가져온다. 정렬과 `where`를 부르는 차례는 그대로다.
- `scopeFromSubset`은 표를 차례로 돌며 `read`가 범위를 돌려주는 첫 종류를 쓴다. 표의 차례(task, project, range)가 main의 `if` 차례와 같다.
- `scopeKey`, `matchesScope`, `matchesAny`, `scopeFromSubset`, `taskQuery`의 이름과 인자는 그대로라 부르는 곳은 고치지 않았다.
- `as` 단언 없이 표를 읽는다. 종류를 제네릭 `K`로 받아 `ScopeKindRules<TaskScope>[K]`를 읽으면 TypeScript가 그 종류의 규칙과 범위를 짝지어 준다
  ([TypeScript 4.6 Indexed Access Inference Improvements](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-4-6.html), [PR #47109](https://github.com/microsoft/TypeScript/pull/47109)).
  이 꼴은 `keyOf(kind, scope)`처럼 종류와 범위를 따로 받아, 둘이 같은 값에서 왔는지는 타입이 보지 않는다. 이 함수들은 파일 안에만 있고 부르는 곳은
  모두 `scope.kind`와 `scope`를 함께 넘긴다.

### 기각한 대안

| 방법 | 까닭 |
| --- | --- |
| 지금 네 함수를 두고 `scopeFromSubset`에만 `never` 검사 | 읽는 쪽은 종류마다 `if`라 `never`로 좁힐 값이 없고, 조회 조건과 되읽기가 여전히 두 파일에 떨어진다 |
| 표를 `TaskScope`로 받아 `as`로 맞추기 | 레포 관례(docs/conventions/type-safety.md "추론을 우회하지 않는다")에 어긋난다. 제네릭 꼴로 단언 없이 된다 |

## 확인한 것

로컬(의존성 `bun install --frozen-lockfile`)에서 잰 값이다. CI 값은 PR의 검사로 본다.

**새 테스트(`scope.test.ts`, 13개).** 종류 셋마다 실제 `createTaskServerCache`에서 `taskQuery` 라이브 쿼리를 열면 `snapshot`이 같은 범위로
불린다(왕복). 경계 행(범위 첫날과 마지막 날, 바로 바깥, 다른 프로젝트, 다른 id)에서 라이브 쿼리 결과와 `matchesScope`가 같다. 네 종류의 키 문자열,
projects 판정, 조건 없는 subset의 오류 문구를 고정한다. 종류를 더한 유니온에 표가 맞지 않음을 `@ts-expect-error`로, 표의 차례를 `Object.keys`로 본다.
앞의 12개는 바꾸기 전 코드에서도 통과했다.

**옛 코드와 견줌(임시 테스트, 올리지 않음).** 옛 `scope.ts`·`queries.ts`를 옆에 두고 범위 47개(range 21, task 21, project 4, projects 1)와
업무 54개로 견줬다. 키 47개, 판정 2,538쌍, 세 범위씩 묶은 `matchesAny`, 조회 46개의 결과와 순서, 비교식 여덟 가지(id·projectId eq, date gte·lte·gt·lt,
숫자 id, 다른 필드)의 모든 조합 256개에 대한 `scopeFromSubset`의 결과나 오류 문구(범위 208, 오류 48)가 모두 같았다. 새 코드에 변이를 넣으면 이 비교가 실패함도 봤다.

**변이.** `scope.ts`에 하나씩 넣고 `tsc`와 `scope.test.ts`·`queries.test.ts`·`server-cache.test.ts`를 돌렸다.

| 변이 | tsc | 테스트 |
| --- | --- | --- |
| range 조회 조건만 `gt` | 실패(쓰지 않는 import) | 19개 실패(왕복, 판정 일치 포함) |
| project 되읽기만 지움 | 실패(쓰지 않는 인자) | 4개 실패(왕복 포함) |
| 메모리 판정 range를 `<` | 통과 | 판정 일치 실패 |
| range 키의 순서를 바꿈 | 통과 | 키 고정 실패 |
| 절반: 조회·되읽기는 `gt`, 메모리 판정은 그대로 | 실패(쓰지 않는 import) | 판정 일치 실패 |
| 절반: 조회에만 첫날을 빼는 조건, `gte`는 그대로 | 통과 | 판정 일치 실패 |
| projects 판정을 `true` | 통과 | projects 판정 실패 |
| 표의 차례를 range 먼저 | 통과 | 차례 고정 실패 |
| 표에서 task 종류를 뺌 | TS2561 | 실패 |
| range의 `lookup`을 `null` | TS2322(range로 `taskQuery`를 부르는 곳) | 실패 |
| `taskScopeSchema`에 종류를 더하고 표는 그대로 | TS1360(`satisfies`) | 통과 — 타입 검사만 막는다 |

**웹 전체 테스트(로컬).** main 1,097개 가운데 29개 실패, 이 변경 1,110개 가운데 29개 실패로, 실패는 두 쪽 모두 `src/app/session-cookies.test.ts`
하나의 같은 29개다. 늘어난 13개는 새 테스트다.

## 완료 기준

- [x] 종류마다 키, 메모리 판정, 조회 조건, 되읽기가 `TASK_SCOPE_KINDS` 한 곳에 있다
- [x] 종류를 더하고 규칙을 빠뜨리면 타입 검사가 실패한다
- [x] 키, 판정, 조회 결과, 되읽기가 옛 코드와 같다
- [x] `tsc --noEmit`(web), biome 통과

## 대화 기록

> **사용자**(2027-01-01): 한회차 더해봐

> **Claude(코디네이터)**: 너는 tooday(load28/tooday) 125회차 T410의 개발 세션이다. [중략] 요지: 웹의 업무 범위 종류마다 키, 메모리 판정, 조회 조건, subset 되읽기(scopeFromSubset)를 한 곳에 나란히 두고, 종류를 빠뜨리면 컴파일 오류가 나게 한다. 지금은 scopeFromSubset에서 종류를 빠뜨려도 실행해야만 알 수 있다. as 단언으로 억지로 맞추지 않는다. 테스트 셋: taskQuery로 연 조회가 같은 범위로 snapshot을 부르는지(왕복), 메모리 판정과 조회 결과가 같은지(판정 일치), 키 문자열이 지금과 같은지(키 고정). 동작은 바뀌지 않아야 한다. [중략]

## 작업 로그

- 2027-01-01: 안전망 테스트를 바꾸기 전 코드에서 먼저 통과시킨 뒤 표로 옮겼다. 옛 코드와의 비교와 변이는 로컬에서 재고, 그 파일은 올리지 않았다.
