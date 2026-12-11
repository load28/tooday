# T021 — 계약 단일 선언 잔여 (드리프트 가능 지점 봉인)

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-07-10
- 완료: 2026-12-11

## 배경

type-safety.md 컨벤션("한 곳에 선언, 파생으로 사용")을 지키지 않아 web↔bff가
조용히 어긋날 수 있는 지점들. 재조사(2026-07-10)에서 발견.

1. **`STATUS_ORDER` 재하드코딩** — `apps/web/src/entities/task/status.ts:4`
   `['todo','doing','done'] as const`. `packages/shared/src/task.ts:3`의
   `TASK_STATUSES`가 원본인데 타입이 `readonly TaskStatus[]`라 멤버 누락/중복/
   순서 변경이 컴파일을 통과한다.
2. **SSE 이벤트명 문자열 이중화** — BFF `apps/bff/src/app.ts:83,87,90`
   (`event: 'change'`, `'ping'`) vs web
   `apps/web/src/features/today/use-task-sync.ts:52`
   (`addEventListener('change', ...)`). 경로(`SYNC_EVENTS_PATH`)는 공유하면서
   이벤트명 절반은 맨 리터럴 — 서버가 이름을 바꾸면 클라이언트가 무음으로 수렴
   중단.
3. **BFF `update()`의 수동 필드→컬럼 매핑** —
   `apps/bff/src/modules/task/adapters/sql.ts:217-227`이 `TaskPatch` 필드를
   손으로 열거. web 쪽은 `entities/task/patch.ts`가 스키마에서 제네릭하게
   파생하므로, `taskPatchSchema`(`packages/shared/src/task.ts:64`)에 필드를
   추가하면 web 낙관 패치는 자동 반영되는데 서버는 조용히 무시 — 두 LWW
   적용기가 드리프트.
4. **`TaskRangeRequest` 인라인 재타이핑** —
   `apps/web/src/features/today/use-task-sync.ts:16,78`과
   `apps/bff/src/modules/task/ports.ts:19-25`가 `{from,to}`를 손으로 재선언.
   shared의 `TaskRangeRequest`(`task.ts:147`) 참조로 통일.
5. **web tsconfig의 `@bff/*` 딥임포트 알리아스 개방** —
   `apps/web/tsconfig.json`에 `"@bff/*": ["../bff/src/*"]`가 있는데
   dependency-cruiser에 web→bff 내부 차단 규칙이 없다. 현재 미사용이지만 계약
   (packages/shared + `AppRouter` 타입)을 우회할 수 있는 열린 문. 알리아스를
   제거하거나 depcruise forbidden 규칙 추가.
6. **(기록만) `row.project_id as string`** —
   `apps/bff/src/modules/task/adapters/sql.ts:175`. `where('project_id','is not',null)`
   를 Kysely가 내로잉 못해 기능상 정당하나, 정확성이 다른 곳의 where절에 묶인
   무검증 단언. 여유 있으면 타입드 헬퍼로.

## 진행 현황 (2026-12-11, T083 머지 후 main 기준)

위 배경은 조사 당시 기록으로 그대로 둔다. 지점별 현재 상태:

1. **해결** — T075 (#84). `STATUS_ORDER`가 `TASK_STATUSES`를 그대로 쓴다
   (`apps/web/src/entities/task/status.ts:4`).
2. **해결** — T076 (#85). 공유 상수 `SYNC_CHANGE_EVENT`를 BFF `apps/bff/src/app.ts`와 web
   `apps/web/src/app/task-events.ts`가 함께 쓴다. `'ping'`은 서버만 보내고 클라이언트가 듣지
   않아 리터럴로 둔다(`apps/bff/src/app.ts:211`).
3. **해결** — SQL 어댑터는 T087의 `TASK_PATCH_COLUMNS`
   (`apps/bff/src/modules/task/adapters/sql.ts:65`), memory 어댑터는 T089의 `TASK_PATCH_FIELDS`
   (`apps/bff/src/modules/task/adapters/memory.ts:71`)가 모든 `TaskPatch` 키를 대응시킨다. 키가 빠지면
   두 어댑터 모두 컴파일 오류가 난다.
4. **해결** — web: 원래 지점 `use-task-sync.ts`는 T040에서 파일째 없어졌고, 남은 지점
   `apps/web/src/features/today/week.ts`의 `weekRange()`는 T078 (#87). bff:
   `apps/bff/src/modules/task/ports.ts:23`의 `ListTasksRangeInput`은 T083 (#93)이
   `TaskRangeRequest`를 확장하게 했다. 같은 파일 55줄의 `ListTasksForInsightsInput`은
   요청 계약이 아니라 서버가 계산한 집계 기간이라 이 항목 범위가 아니다(T078과 같은 판단).
5. **해결** — T079 (#88)가 의존 규칙 `web-only-bff-entry`를 넣고, T080 (#89)이
   `apps/web/tsconfig.json`의 `@bff/*` 별칭을 지웠다.
6. **해결** — T085. `countsByProject`가 쿼리에 `$narrowType<{ project_id: NotNull }>()`를 선언해
   `row.project_id as string` 캐스트가 없어졌다(`apps/bff/src/modules/task/adapters/sql.ts:240`).

## 작업 내용

- `STATUS_ORDER`를 `TASK_STATUSES` re-export/파생으로 교체.
- `SYNC_EVENT_CHANGE`(및 ping) 상수를 `packages/shared`에 추가, 양쪽 소비.
- `TaskPatch`→컬럼 매핑을 타입드 맵(`satisfies Record<keyof TaskPatch, ...>`)으로
  구동해 새 키 추가 시 컴파일 에러가 나게 한다.
- `{from,to}` 인라인 타입을 `TaskRangeRequest` 참조로 교체.
- `@bff/*` 알리아스 제거 (또는 depcruise 규칙 — 제거가 더 단순하면 제거).

## 완료 기준

- [x] 위 6개 지점이 단일 선언에서 파생된다 (필드/이름 변경 시 컴파일 에러)
- [x] `bun run typecheck` / `bun run lint:deps` / 기존 테스트 전체 통과

## 대화 기록

> **사용자**: 재조사를 하자 기존 14번 미처리로 결론을 내자
>
> **Claude** (계약·타입 조사 에이전트 보고 원문, 이 태스크 해당 부분):
>
> **F1 — `STATUS_ORDER` re-hardcodes the status list instead of deriving from
> `TASK_STATUSES`** [중략] a dropped/extra/reordered member compiles clean —
> the exact failure the convention exists to prevent.
>
> **F3 — SSE event names are hardcoded string literals on both sides** [중략]
> Rename the event server-side and the client silently stops converging — no
> compile error.
>
> **F4 — BFF `update()` hand-maps each `TaskPatch` field to a column with no
> exhaustiveness link** [중략] Adding a field to `taskPatchSchema` updates the
> web optimistic patch automatically but is silently ignored by the server
> writer — the two LWW appliers drift.
>
> **F2 / F5 / F7** [중략]
>
> **사용자**: 다른것도 지금하자
>
> **Claude**: 네, 남은 두 후보를 지금 시작합니다. 아키텍처 세션이 두 PR을 동시에 진행할 수 있게 설계하고 있습니다.
>
> - **테스트 범위 타입:** `app.test.ts`에서 직접 적은 범위 타입을 공용 타입으로 맞춥니다.
> - **T021 문서 정리:** 해결된 항목은 해결로 표시하고, 남은 항목의 범위를 정리합니다.
>
> **사용자**: 중단하자
>
> **Claude**: 두 후보의 설계 작업을 중단시켰습니다. 저장소는 아무것도 바뀌지 않았습니다.
>
> 오후 2시 42분에 도는 4회차 루틴은 아직 켜져 있습니다. 이것도 멈출까요?
>
> **사용자**: 루틴도 멈춰
>
> **Claude**: 루틴을 껐습니다. 4시간마다 돌던 리팩토링 회차가 이제 자동으로 시작되지 않습니다. 설정은 남아 있어서 말씀하시면 다시 켤 수 있습니다.
>
> **사용자**: 루틴도 켜고 하던 작업 계속하자
>
> **Claude**: 루틴을 다시 켰고, 멈췄던 두 작업의 설계도 다시 시작했습니다.
>
> - **테스트 범위 타입:** `app.test.ts`에서 직접 적은 범위 타입을 공용 타입으로 맞춥니다.
> - **T021 문서 정리:** 해결된 항목에 해결 표시를 하고, 남은 항목의 범위를 정리합니다.
>
> **Claude**: 두 작업은 동시에 진행합니다. 오후 2시 42분에 루틴이 돌 때 이 작업이 아직 진행 중이면, 루틴은 새 회차를 시작하지 않고 넘어갑니다.

## 작업 로그

- 2026-12-11: T084에서 지점별 진행 현황을 기록하고 상태를 진행중으로 바꿨다. 코드 변경 없음.
- 2026-12-11: T085에서 6번을 해결로 표시하고 3번의 줄 번호를 고쳤다.
- 2026-12-11: T087에서 3번을 SQL 해결, memory 남음으로 바꾸고 6번의 줄 번호를 고쳤다.
- 2026-12-11: T089에서 3번을 해결로 표시했다. 1~6번이 모두 해결되어 상태를 완료로 바꿨다.
