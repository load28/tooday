# T087 — SQL 어댑터 `update()`의 패치→컬럼 매핑을 타입드 맵으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/modules/task/adapters/sql.ts`의 `update()`는 `TaskPatch`의 여섯 필드를 스프레드 여섯 줄로
컬럼에 손으로 대응시켰다. 공유 스키마 `taskPatchSchema`(`packages/shared/src/task.ts:99`)에 필드를 더해도
컴파일러가 알려 주지 않아, web 낙관 패치는 새 필드를 적용하는데 서버는 조용히 무시할 수 있었다(T021 3번).

## 작업 내용

- `sql.ts`에 `TASK_PATCH_COLUMNS`를 둔다. 타입은
  `{ [K in keyof TaskPatch]-?: (patch: TaskPatch, now: Date) => Updateable<TasksTable> }`이고, 각 항목은 기존
  스프레드 한 줄과 1:1로 대응한다. `status` 항목은 `completed_at`도 같은 규칙으로 계산한다.
- `toTaskColumns(patch, now)`가 `Object.values(...).reduce<Updateable<TasksTable>>(…, {})`로 항목들을 합친다.
  누적은 biome `noAccumulatingSpread` 때문에 스프레드 대신 `Object.assign`을 쓴다. 누적 타입은 제네릭 인자로
  주어 캐스트를 쓰지 않는다.
- `set()`에서는 여섯 줄 대신 `...toTaskColumns(patch, now)`를 쓴다.
- 적용 컬럼, undefined 생략, `completed_at` 규칙, `version`·`updated_at`·`sync_seq`, where 조건, 반환값은 그대로다.
- 범위는 SQL 어댑터뿐이다. memory 어댑터의 같은 매핑은 다음 단계다.
- `adapters.test.ts`에 여섯 필드를 한 번에 패치하는 계약 테스트를 더한다. `projectId` 때문에 프로젝트를 먼저 만든다.
- T021 문서의 3번을 "SQL 해결, memory 남음"으로 고친다.

## 완료 기준

- [x] `update()`에 필드별 스프레드가 없고 `TASK_PATCH_COLUMNS`가 모든 `TaskPatch` 키를 갖는다
- [x] 스키마에 필드를 더하면 TS2741, 잘못된 컬럼·값 타입은 TS2322가 난다
- [x] 새 계약 테스트가 memory와 SQL(PostgreSQL) 둘 다에서 통과한다
- [x] `bun run typecheck`, `bun run check`, `bun run lint:deps` 통과

## 대화 기록

> **Claude**: T087 설계에 동의합니다. 보완할 점은 없습니다.
>
> - **main(34f5b7b) 실험:** 설계대로 `TASK_PATCH_COLUMNS`와 `toTaskColumns`를 넣으면 bff `tsc --noEmit`와 `biome check`가 캐스트 없이 통과합니다. `reduce`의 누적 타입은 제네릭 인자 `reduce<Updateable<TasksTable>>(…, {})`로 주면 캐스트가 필요 없습니다.
> - **타입 검사 확인:** 공유 스키마에 필드를 하나 더하면 TS2741이 납니다. 잘못된 컬럼 이름과 잘못된 값 타입은 TS2322가 납니다.
> - **테스트:** 6개 필드를 한 번에 패치하는 계약 테스트는 `projectId` 때문에 프로젝트를 먼저 만들어 두겠습니다. `completed_at`은 `Task`에 드러나지 않으므로 이 테스트가 아니라 기존 인사이트 테스트가 확인합니다.
>
> 합의를 확인해 주시면 구현하겠습니다.

## 작업 로그

- 2026-12-11: `TASK_PATCH_COLUMNS`·`toTaskColumns`를 넣고 `update()`가 이를 쓰게 했다. 계약 테스트를 더했다.
  로컬 PostgreSQL 16에서 어댑터 테스트 44개가 memory·SQL 모두 통과했다. `startAt` 항목을 `{}`로 바꾸면 새
  테스트가 SQL에서 실패하고, main의 기존 테스트는 통과했다(새 테스트가 더한 검사).
- 2026-12-11: 합의 답에서 `completed_at`을 기존 인사이트 테스트가 확인한다고 했으나 틀렸다. 코드에서
  `completed_at`을 읽는 곳이 없어 어떤 테스트도 확인하지 않는다. 이 태스크에서는 기존 규칙을 1:1로 옮기는 것으로
  동작을 유지했다.
