# T083 — bff 범위 조회 입력을 공유 계약 `TaskRangeRequest`에서 파생

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

T021 4번 항목은 `{from, to}` 인라인 재타이핑을 `TaskRangeRequest` 참조로 바꾸라고 한다. T078은 web 쪽만 고쳤고,
bff에는 아직 손으로 적은 곳이 남아 있다.

- `apps/bff/src/modules/task/ports.ts`의 `ListTasksRangeInput`이 `from: string; to: string`을 직접 선언한다.
  같은 파일의 `CreateTaskInput`은 `CreateTaskRequest`를 확장하는데, 이것만 계약과 따로 선언돼 있다.
- `apps/bff/src/app.test.ts`의 `rangePath`와 `get`이 인자 타입을 `{ from: string; to: string }`으로 다시 적는다.

계약의 `from`·`to` 이름이나 형식이 바뀌어도 이 선언들은 따라가지 않는다.

## 작업 내용

- `ListTasksRangeInput`을 `TaskRangeRequest`를 확장하고 `userId`만 더하는 형태로 바꾼다(`CreateTaskInput`과 같은 형태).
- `app.test.ts`의 `rangePath`, `get` 인자 타입을 `TaskRangeRequest`로 바꾼다. 일부러 보내는 잘못된 범위(63일, 역순)도
  문자열이라 타입에 맞는다. 스키마의 입력·출력 타입이 같아 `InferOutput`이어도 차이가 없다.
- 지워지는 `ports.ts`의 `'YYYY-MM-DD' inclusive` 설명이 저장소에서 "양 끝 날짜 포함"을 말하던 유일한 곳이라, 그 의미를
  주석 대신 테스트로 고정한다. `adapters.test.ts`의 범위 조회 테스트(memory·SQL 두 구현에 같이 돈다)에 범위 첫날(`from`)과
  마지막 날(`to`)에 있는 태스크를 더하고 결과에 포함되는지 확인한다. 테스트 이름에도 "양 끝 날짜 포함"을 적는다.

- 기각: 설명 문구를 shared 계약 선언으로 옮기기 — 주석은 사용자가 지시할 때만 추가한다는 규칙과 충돌한다.
- 범위 밖: `ListTasksForInsightsInput` — 인사이트 요청은 `{today, days}`이고 범위는 서버가 계산하는 내부 값이다(T078과 같은 판단).

바뀌지 않는 것: 런타임 동작, 어댑터 구현, insights 입력.

## 완료 기준

- [x] bff 소스에서 task.range 입력으로 `from: string; to: string`을 손으로 적은 곳이 없다
- [x] shared의 `to`를 임시로 바꾸면 ports 소비처와 테스트가 컴파일에 실패한다
- [x] 어댑터의 경계 비교(`>= from`, `<= to`)를 바꾸면 범위 조회 테스트가 실패한다
- [x] `bun run typecheck` / `bun run check` / `bun run lint:deps` 통과, `bun test` 결과가 main과 같다

## 대화 기록

> **사용자**: 다른것도 지금하자
>
> **사용자**: 루틴도 켜고 하던 작업 계속하자
>
> **Claude**: T083 설계에 동의합니다. 다만 보완이 하나 필요합니다.
>
> main(7b381f6)에서 설계대로 바꿔 보고 되돌렸습니다(커밋 없음). bff tsc 0건, biome 통과였습니다. shared의 `to`를 임시로 바꾸면 memory 어댑터 등 소비처가 컴파일 실패하는 것도 확인했습니다. insights 입력을 그대로 두는 판단에도 동의합니다.
>
> **보완: "양 끝 포함" 의미가 사라집니다**
> 지금 `ListTasksRangeInput`의 `from`·`to`에는 `/** 'YYYY-MM-DD' inclusive */` 주석이 있습니다. extends로 바꾸면 이 두 줄이 지워지는데, 저장소에서 "to 날짜도 포함"이라고 적힌 곳은 여기뿐입니다. shared의 `isoDateSchema` 설명에는 형식만 있고, 경계를 확인하는 테스트도 없습니다(SQL 어댑터는 `date <= to`).
>
> 선택지는 둘입니다.
> 1. **기존 주석 문구를 shared 계약 선언으로 옮기기:** 새 내용은 아니지만, 주석은 사용자가 지시할 때만 추가한다는 규칙에 걸리는지 판단이 필요합니다.
> 2. **경계 테스트로 고정하기(추천):** `adapters.test.ts`의 범위 조회 테스트에, `to` 날짜에 있는 태스크가 결과에 포함되는지 확인하는 assertion을 하나 더합니다. 주석 없이 의미가 코드로 고정되고, memory·SQL 두 어댑터에 같이 적용됩니다.
>
> 2번으로 가면 파일이 하나(adapters.test.ts) 늘지만, 목적은 "범위 입력을 계약에서 파생하되 의미는 잃지 않는다" 하나로 유지됩니다. 아키텍처 의견을 듣고 합의되면 구현하겠습니다.

## 작업 로그

- 2026-12-11: `ListTasksRangeInput`을 `TaskRangeRequest` 확장으로, `app.test.ts` 인자 타입을 `TaskRangeRequest`로 바꾸고,
  범위 조회 테스트에 첫날·마지막 날 태스크를 더했다.
- 2026-12-11: 검증 — `bun run typecheck`·`bun run check`·`bun run lint:deps` 통과. 메모리 어댑터의 `>= from`·`<= to`를
  각각 `>`·`<`로 바꾸면 새 테스트가 실패한다(기존 테스트는 `< to` 변경을 잡지 못했다). 공유 스키마의 `to`를 임시로
  바꾸면 ports·라우터·어댑터·테스트에서 컴파일 오류가 난다.
