# T095 — stalled 필터가 표본 충분 가드를 재사용

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

[T088](T088-insights-sample-type-guard.md)에서 `apps/bff/src/modules/task/insights.ts`의 weakTime·weakWeekday 필터는
표본 충분 가드 `hasEnoughSample`로 바뀌었다. 그 문서의 "범위 밖: stalled 필터"가 남은 자리였다.
stalledProject 필터는 7줄짜리 인라인 술어로 `plannedCount >= MIN_GROUP_SAMPLE`와 `completionRate !== null`을
다시 적고, `projectId`·`name`의 null 검사와 `STALLED_RATE` 비교를 한데 묶고 있었다. 표본 규칙이 바뀌면
weakTime·weakWeekday는 가드를 따라가지만 stalled만 조용히 어긋날 수 있었다.

## 작업 내용

- `type ProjectRow` 아래에 가드 `isNamedProject<T extends ProjectRow>(row: T): row is T & { projectId: string; name: string }`를
  둔다. 본문은 `projectId !== null && name !== null`.
- stalled 필터를 `byProject.filter(hasEnoughSample).filter(isNamedProject).filter((row) => row.completionRate < STALLED_RATE)`로
  바꾼다. 표본, 이름, 비율 순으로 읽힌다.
- 술어는 모두 순수하고 서로 독립이라, 같은 행이 같은 순서로 나온다. `minBy`와 `params`는 그대로이고, 바로 위 주석도 맞는다.

## 완료 기준

- [x] stalled 필터가 `MIN_GROUP_SAMPLE`와 완료율 null 검사를 직접 적지 않고 `hasEnoughSample`을 쓴다
- [x] `.filter(isNamedProject)`만 빼면 tsc 오류가 나서, 가드가 `projectId`·`name`의 타입 근거임을 확인한다
- [x] `bun run typecheck`, `bun run check`, `bun run lint:deps` 통과
- [x] `insights.test.ts` 37개 통과

## 대화 기록

> **Claude**: 주간 사용량은 10%라서 8회차를 바로 시작했습니다. 이번 회차부터는 아키텍처와 개발 세션을 새로 띄웁니다. 지금 새 아키텍처 세션이 PR 2개를 설계하고 있습니다.
>
> **Claude**: 8회차 설계가 나왔습니다. 새 개발 세션 두 개에 하나씩 넘겼고, 지금 각자 설계를 검토하고 있습니다.
>
> - **T094:** 서버가 tRPC 에러에 싣는 appCode 타입이 웹까지 추론되게 합니다. 그러면 웹에서 에러 데이터를 캐스트하던 코드를 지울 수 있습니다.
> - **T095:** insights의 stalled 필터가 표본이 충분한지 판단할 때, 다른 필터와 같은 가드(`hasEnoughSample`)를 쓰게 합니다.
>
> **Claude**: 두 PR은 건드리는 파일이 겹치지 않아서 동시에 진행합니다.
>
> [중략]
>
> **Claude**: T095 설계에 그대로 동의합니다. 바로 구현을 시작합니다.
>
> - **타입 흐름:** `hasEnoughSample`이 `completionRate`를, `isNamedProject`가 `projectId`·`name`을 차례로 좁힙니다. 그래서 `minBy`와 `params`는 캐스트 없이 그대로 통합니다.
> - **동작:** 조건 넷이 모두 순수하고 서로 독립이라, 거르는 순서를 바꿔도 같은 행이 같은 순서로 나옵니다.
> - **위 주석:** "(이름을 아는 프로젝트만)"을 포함해 바뀐 코드와도 맞습니다.
>
> 새 가드에는 주석을 달지 않습니다.
>
> **Claude**: T095는 개발이 설계에 그대로 동의해서 구현을 시작했습니다.

## 작업 로그

- 2026-12-11: `isNamedProject` 가드를 더하고 stalled 필터를 `hasEnoughSample`·`isNamedProject`·비율 필터 체인으로 바꿨다.
  검증: bff·web typecheck, biome check, lint:deps, `insights.test.ts` 37개 통과. `.filter(isNamedProject)`만 지우면
  `params`의 `projectId`·`name`에서 tsc 오류(TS2322)가 난다.
