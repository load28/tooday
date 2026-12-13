# T157 — 마이그레이션이 만든 인덱스·제약을 정의까지 테스트로 고정

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

T150의 `apps/bff/src/platform/db/migrations.test.ts`는 테이블·컬럼·NULL 허용 여부만 고정한다. 마이그레이션이 만드는
인덱스와 CHECK·외래 키 제약은 아무 테스트도 지키지 않는다.

- 동기화 쿼리가 기대는 인덱스(`projects_user_id_sync_seq`, `tasks_user_id_sync_seq`)와 부분 인덱스
  (`*_deleted_at ... WHERE (deleted_at IS NOT NULL)`)를 빼거나 조건을 지워도 테스트는 통과한다.
- `apps/bff/src/platform/db/migrations.ts` 0001의 규칙("CHECK의 허용값 목록은 당시 값을 리터럴로 동결한다. 값이 늘면
  제약을 바꾸는 새 마이그레이션을 추가한다")을 아무것도 강제하지 않는다. `packages/shared/src/task.ts`의 `PROJECT_COLORS`나
  `TASK_STATUSES`에 값만 더하면 화면은 새 값을 보내고 DB CHECK가 거절한다. main `c870232`에서 `PROJECT_COLORS`에 `'red'`를
  더해도 `migrations.test.ts`는 통과한다.
- 계정 삭제 CASCADE, 프로젝트 삭제 시 `tasks.project_id`를 비우는 `SET NULL`도 고정되어 있지 않다.

근거:
- PostgreSQL 16 문서 [pg_indexes](https://www.postgresql.org/docs/16/view-pg-indexes.html)의 `indexdef`:
  "Index definition (a reconstructed CREATE INDEX command)".
- PostgreSQL 16 문서 [pg_constraint](https://www.postgresql.org/docs/16/catalog-pg-constraint.html)의 `contype`:
  "`c` = check constraint, `f` = foreign key constraint, `p` = primary key constraint, `u` = unique constraint, …",
  `connamespace`: "The OID of the namespace that contains this constraint".
- PostgreSQL 16 문서 [System Information Functions](https://www.postgresql.org/docs/16/functions-info.html)의
  `pg_get_constraintdef`: "Reconstructs the creating command for a constraint. (This is a decompiled reconstruction, not the
  original text of the command.)" 그래서 기대값은 마이그레이션 원문이 아니라 PostgreSQL 16이 재구성한 문장이다. CI도 `postgres:16`이다.

## 작업 내용

- `migrations.test.ts`에 기대값 두 개를 더한다.
  - `SCHEMA_INDEXES`: 인덱스 이름 → `pg_indexes.indexdef` 16개. PK·UNIQUE 제약의 인덱스도 여기서 고정한다.
    `refresh_tokens`의 `sessions_*` 인덱스는 지금 이름 그대로 둔다.
  - `SCHEMA_CONSTRAINTS`: 제약 이름 → `pg_get_constraintdef` 결과. CHECK 8개와 외래 키 5개다. 값 목록 CHECK
    `projects_color_valid`, `tasks_status_valid`는 `oneOf(column, values)`로 `PROJECT_COLORS`, `TASK_STATUSES`에서 만든다.
- 테스트 두 개를 더한다. 현재 스키마의 `pg_indexes`(이력 테이블 두 개 제외)와 `pg_constraint`(`contype`이 `c`, `f`)를 읽어
  이름 → 정의 객체로 모으고 `toEqual`로 비교한다. shared 허용값만 바꾸고 마이그레이션을 더하지 않으면 테스트가 실패한다.
- 마이그레이션은 상수를 import하지 않는다(불변 이력). 테스트가 상수에서 기대값을 만들어 0001의 규칙을 강제한다.

바뀌지 않는 것: API, 화면, 마이그레이션, 어댑터 코드, `schema.ts`, shared 허용값.

기각한 대안:
- 인덱스 이름만 비교: 부분 인덱스 조건이나 컬럼 순서가 바뀌어도 잡지 못한다.
- 값 목록 CHECK를 원문 리터럴로 고정: shared에 값이 늘어도 테스트가 통과해 0001의 규칙을 강제하지 못한다.
- 시퀀스·기본값까지 비교: 이번 문제(성능이 기대는 인덱스, 데이터 계약)와 목적이 다르다.

## 완료 기준

- [x] 새 테스트 DB에서 `PROJECT_COLORS`에 값을 더하거나, `*_deleted_at` 부분 인덱스 조건을 지우거나, `*_user_id_sync_seq`
  인덱스를 빼거나, `tasks.project_id`의 `SET NULL`을 지우거나, `tasks_title_not_empty`를 빼면 테스트가 실패한다
- [x] bff typecheck, `biome check`, lint:deps, bff 전체 테스트 통과(PG_TEST_URL, REDIS_TEST_URL)

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> [중략]
>
> **사용자**: 멈춘 회차를
> 계속해보자 멈추는건 내가 지시하겠음
>
> [중략]
>
> **사용자**: 앞으로 3개의 회차만 더하고 멈추자

## 작업 로그

- 2026-12-13: 아키텍처 설계(39회차). 초안 diff를 origin/main c870232에 적용해 확인했다.
- 2026-12-13: 구현. 초안 diff를 그대로 적용했다. 변이마다 테스트 DB를 지우고 다시 만들어 확인했다: `PROJECT_COLORS`에 `'red'`
  추가, `*_deleted_at` 부분 인덱스의 `WHERE` 제거, `*_user_id_sync_seq` 인덱스 제거, `tasks.project_id` 외래 키의 `SET NULL`
  제거, `tasks_title_not_empty` 제거가 각각 1 fail이다. 같은 `'red'` 변이는 main c870232의 테스트로는 통과한다.
  bff·web typecheck, `biome check`, lint:deps, bff 전체 테스트 636 pass / 0 fail(PG16·Redis 7 로컬, 전용 테스트 DB).
