# T150 — DB 스키마 전체를 DatabaseSchema 타입과 맞추는 테스트

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

T148(main `218c385`)이 더한 `apps/bff/src/platform/db/migrations.test.ts`는 `tasks` 테이블의 컬럼 이름만
`TasksTable` 타입과 비교한다. 나머지 4개 테이블(`users`, `refresh_tokens`, `projects`, `sync_counters`), 테이블 목록,
NULL 허용 여부는 DB와 `DatabaseSchema`(`apps/bff/src/platform/db/schema.ts`)가 어긋나도 아무것도 잡지 못한다.
예를 들어 타입은 `Date`인데 DB 컬럼이 nullable이면 컴파일은 통과하고 런타임에 `null`이 나온다.

지금은 다섯 테이블 모두 컬럼 이름과 NULL 허용 여부가 타입과 맞는다(이 태스크의 테스트가 통과한다).

근거:
- PostgreSQL 16 문서 [information_schema.columns](https://www.postgresql.org/docs/16/infoschema-columns.html)의
  `is_nullable`: "YES if the column is possibly nullable, NO if it is known not nullable".
- TypeScript [`satisfies`](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-4-9.html#the-satisfies-operator):
  객체 리터럴의 초과 키와 누락 키를 함께 검사한다.
- Kysely `Selectable`: `Generated` 같은 `ColumnType`을 select 결과 타입으로 풀어 준다.
- Kysely 0.29.9 `kysely/migration`이 이력 테이블 이름 `DEFAULT_MIGRATION_TABLE`, `DEFAULT_MIGRATION_LOCK_TABLE`을 내보낸다.
  `apps/bff/src/platform/db/migrate.ts`의 `Migrator`는 이름을 바꾸지 않으므로 이 두 테이블이 이력 테이블이다.

## 작업 내용

- `migrations.test.ts`: 기대값을 `SCHEMA_COLUMNS` 하나로 둔다. 테이블 → 컬럼 → `'YES' | 'NO'`(NULL 허용) 객체이고,
  `satisfies { [Table in keyof DatabaseSchema]: ColumnNullability<Selectable<DatabaseSchema[Table]>> }`로 타입과 묶는다.
  `ColumnNullability<Row>`는 컬럼 타입에 `null`이 들어 있으면 `'YES'`, 아니면 `'NO'`다. 타입에서 테이블·컬럼이 늘거나
  줄거나 NULL 허용이 바뀌면 `tsc`가 먼저 실패한다.
- 테스트는 `information_schema.columns`에서 현재 스키마의 컬럼을 읽어(이력 테이블 두 개 제외) 같은 모양의 객체로 모으고
  `SCHEMA_COLUMNS`와 `toEqual`로 비교한다. 마이그레이션이 타입과 어긋나면 테스트가 실패한다. 기존 `TASKS_TABLE_COLUMNS`는
  이 객체에 흡수된다.

바뀌지 않는 것: API, 화면, 마이그레이션, 어댑터 코드, `schema.ts`.

기각한 대안:
- 테이블마다 따로 테스트: 테이블 목록 자체(새 테이블, 빠진 테이블)를 확인하지 못한다.
- 컬럼 타입(`data_type`)까지 비교: TS 타입과 SQL 타입이 1:1로 대응하지 않아(`string`이 `text`·`date`·`uuid` 등) 계약을 새로 정해야 한다.

## 완료 기준

- [x] 스키마 타입에서 NULL 허용을 바꾸거나(`sessions_valid_after`를 `Date`로, `project_id`를 `string`으로) 컬럼을 더하면 `tsc`가 실패한다
- [x] 새 테스트 DB에서 마이그레이션으로 컬럼을 nullable로 바꾸거나, 테이블을 더하거나, 0009를 빼면 테스트가 실패한다
- [x] bff typecheck, `biome check`, bff 전체 테스트 통과(PG_TEST_URL)

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> [중략]
>
> **사용자**: 주간한고 70프로까지 회차를 진행하자

## 작업 로그

- 2026-12-13: 아키텍처 설계(36회차). 초안 diff를 origin/main 218c385에 `git apply --check`로 확인했다.
- 2026-12-13: 구현. 초안 diff를 origin/main 218c385에 그대로 적용했다. 변이 확인: `sessions_valid_after`를 `Date`로,
  `project_id`를 `string`으로 바꾸면 `migrations.test.ts`에서 TS2322, `SyncCountersTable`에 컬럼을 더하면 TS2741로 `tsc`가
  실패한다. 새 테스트 DB에서 0010으로 `users.name`을 nullable로 바꾸거나 테이블을 더하거나 0009를 목록에서 빼면 각각 1 fail이다.
  bff typecheck, `biome check`, bff 전체 테스트 625개 중 593 pass / 32 skip(Redis) / 0 fail(PG16 로컬, 전용 테스트 DB).
