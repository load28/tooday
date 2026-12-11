# T089 — memory 어댑터 `update()`의 패치 적용을 타입드 맵으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

T087이 SQL 어댑터의 패치→컬럼 매핑을 타입드 맵으로 바꾼 뒤에도, memory 어댑터
`apps/bff/src/modules/task/adapters/memory.ts`의 `update()`는 `TaskPatch`의 여섯 필드를 `if` 여섯 줄로 하나씩
대입했다. 공유 스키마에 필드를 더해도 memory 어댑터는 조용히 무시할 수 있었다(T021 3번의 남은 부분).

## 작업 내용

- `memory.ts`에 `TASK_PATCH_FIELDS: { [K in keyof TaskPatch]-?: (patch: TaskPatch) => Partial<Task> }`를 둔다.
  각 항목은 기존 `if` 한 줄과 1:1로 대응한다.
- `toTaskFields(patch)`가 `Object.values(...).reduce<Partial<Task>>(…, {})`와 `Object.assign`으로 항목들을 합친다.
  모양은 T087의 `toTaskColumns`와 같다.
- `update()`의 여섯 줄을 `Object.assign(record, toTaskFields(patch))`로 바꾼다.
- `Object.assign(record, patch)`는 쓰지 않는다. 값이 undefined인 키가 기존 값을 덮어쓸 수 있고, 키 누락 검사도 사라진다.
- 반환 타입을 `Partial<Pick<Task, keyof TaskPatch>>`로 좁히는 안도 시험했으나 더 잡히는 오류가 없어 `Partial<Task>`로 둔다.
- 적용 필드, undefined 생략, `version`·`syncSeq`, 반환값은 그대로다. T087의 6필드 계약 테스트가 이미 있어 테스트는 더하지 않는다.
- T021 3번을 해결로 표시하고, 1~6번이 모두 해결되어 T021과 인덱스의 T021 행을 완료로 바꾼다.

## 완료 기준

- [x] memory 어댑터 `update()`에 필드별 `if`가 없고 `TASK_PATCH_FIELDS`가 모든 `TaskPatch` 키를 갖는다
- [x] 스키마에 필드를 더하면 memory.ts와 sql.ts 모두 TS2741이 난다
- [x] 기존 계약 테스트가 memory와 SQL(PostgreSQL) 둘 다에서 통과한다
- [x] `bun run typecheck`, `bun run check`, `bun run lint:deps` 통과

## 대화 기록

> **Claude**: T089 설계에 동의합니다. 보완할 점은 없습니다.
>
> - **main(d217076) 실험:** 설계대로 `TASK_PATCH_FIELDS`와 `toTaskFields`를 넣고 `update()`를 `Object.assign(record, toTaskFields(patch))`로 바꾸면 bff `tsc --noEmit`와 `biome check`가 캐스트 없이 통과하고, memory 어댑터 테스트(T087의 6필드 계약 테스트 포함)도 통과합니다.
> - **타입 확인:** `TaskRecord`가 `Task`를 확장하므로 `Partial<Task>`의 키와 타입이 레코드와 그대로 맞습니다. 반환 타입을 `Pick`으로 좁히는 방법도 시험했지만 더 잡아 주는 오류가 없어 설계대로 `Partial<Task>`가 낫다고 봤습니다.
> - **문서:** 인덱스의 T021 행은 지금 "진행중"이고, 3번이 해결되면 1~6번이 모두 해결되므로 완료로 바꾸겠습니다.
>
> 합의를 확인해 주시면 구현하겠습니다.

## 작업 로그

- 2026-12-11: `TASK_PATCH_FIELDS`·`toTaskFields`를 넣고 `update()`가 이를 쓰게 했다. T021을 완료로 바꿨다.
- 2026-12-11: 검증 — typecheck·check·lint:deps 통과, 로컬 PostgreSQL 16으로 bff 전체 테스트 511 pass·0 fail.
  스키마에 필드를 더하면 memory.ts·sql.ts 모두 TS2741이 났다. memory의 `startAt` 항목을 `{}`로 바꾸면
  6필드 계약 테스트가 memory에서 실패했다.
