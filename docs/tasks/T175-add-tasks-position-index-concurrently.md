# T175 — tasks (user_id, position) 인덱스를 잠금 없이 추가한다: 마이그레이션마다 트랜잭션을 고른다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

- 새 태스크의 위치를 정하는 `lastPosition()`(`apps/bff/src/modules/task/adapters/sql.ts:59`)은
  `where user_id = ? order by position desc limit 1`이다. projects에는 `projects_user_id_position` 인덱스가 있지만 tasks에는 (user_id, position) 인덱스가 없다.
  아키텍처 실측(PG 16, 사용자 2,001명, 2,000×500 + 1×50,000 태스크): 5만 개 사용자 11.8ms(비트맵 스캔 + top-N 정렬), 500개 사용자 2.9ms.
  인덱스 뒤 0.035ms / 0.024ms(Index Only Scan Backward). 생성 765ms.
- 큰 테이블 인덱스는 `CREATE INDEX CONCURRENTLY`를 써야 한다(`docs/conventions/db-migrations.md` "금지").
  그런데 `migrateToLatest`(`apps/bff/src/platform/db/migrate.ts`)는 Kysely `Migrator.migrateToLatest()` 기본값대로 남은 마이그레이션 전부를 트랜잭션 하나로 돌린다.
  `CREATE INDEX CONCURRENTLY`는 트랜잭션 안에서 실행할 수 없어, 규칙을 따를 방법이 없었다.
- position 컬럼은 나중에 수동 정렬 기능에 쓰려고 유지한다(사용자 결정, 2026-12-13).

## 작업 내용

두 부분이다. 실행기 변경은 이 인덱스를 잠금 없이 넣기 위한 수단이고, 쓰는 곳 없는 플래그를 먼저 넣지 않도록 첫 사용처와 함께 낸다.

1. 실행기 — 마이그레이션마다 트랜잭션을 고른다
   - `migrations.ts`: `AppMigration`(`outsideTransaction?: true`)과 `AppMigrationProvider`. `StaticMigrationProvider`와 `MIGRATIONS`가 이 타입을 쓴다.
   - `migrate.ts` `migrateToLatest(db, { provider, lockWait })`: 연결 하나에서 마이그레이션 잠금(`pg_try_advisory_lock(7001, hashtext('migrations'))`,
     `job-lock.ts`의 `tryJobLock`·`releaseJobLock`)을 실행 내내 쥐고, 남은 마이그레이션마다 `migrator.migrateUp({ disableTransactions: outsideTransaction === true })`로 하나씩 적용한다.
     바깥 잠금이 없으면 두 실행기가 같은 남은 목록을 읽고, 한쪽이 마이그레이션 사이에 잠금을 놓는 틈에 다른 쪽이 끼어든다.
     Kysely 안쪽 잠금은 그대로 두지만, 바깥 잠금을 쥔 실행기만 잡으므로 다투지 않는다.
   - 잠금은 막히는 문장(`pg_advisory_lock`)으로 기다리지 않고 1초 간격으로 다시 시도하며, 3,600번(1시간)을 넘기면 실패한다(`MIGRATION_LOCK_WAIT`).
     막히는 문장은 기다리는 동안 스냅샷을 쥐고, `CREATE INDEX CONCURRENTLY`는 두 번째 스캔 뒤 그보다 오래된 스냅샷이 끝나기를 기다려 교착이 된다(#185 리뷰가 재현).
     근거: Flyway `lockRetryCount`("If this lock can't be obtained straight away, Flyway will retry at 1s intervals", 기본 50). golang-migrate #960(같은 교착, try 잠금 폴링으로 수정 방향).
     버린 안: 막히는 잠금에 `lock_timeout`만 걸기(교착 그대로), CIC 전에 잠금 놓기(한 줄 세우기 깨짐), 단일 Job 가정(`migrateOnBoot` 여러 인스턴스에서 남음).
   - 내부 동작 변화: 하나가 실패하면 그 마이그레이션만 롤백되고 앞서 성공한 것은 이력에 남는다. 다음 실행은 실패한 것부터 한다.
     각 마이그레이션은 바로 이전 코드와 호환되므로 옛 Pod에 문제가 없고, 새 Pod는 `pendingMigrations` 검사로 기동을 거부한다(T057).
   - 근거: Flyway `group` 기본값 false("Whether to group all pending migrations together in the same transaction when applying them"),
     스크립트 설정 `executeInTransaction=false`. Rails `disable_ddl_transaction!`.
2. `0010_tasks_user_id_position` (`outsideTransaction: true`)
   - up: `drop index concurrently if exists tasks_user_id_position` → `create index concurrently tasks_user_id_position on tasks (user_id, position)`.
     `CREATE INDEX CONCURRENTLY`가 실패하면 INVALID 인덱스가 남고, PostgreSQL 문서(Building Indexes Concurrently)는 지우고 다시 만들기를 권한다.
     CIC는 먼저 시작된 트랜잭션을 기다리는데, 이 기다림에도 마이그레이션 연결의 `lock_timeout` 3초가 걸린다(열린 트랜잭션 하나로 3초에 실패, INVALID 인덱스 남음을 확인).
   - down: `drop index concurrently if exists`.
3. `docs/conventions/db-migrations.md`: 3초 문장을 "그 마이그레이션은 실패하고"로 고치고, 마이그레이션 잠금 문장을 1초 간격·1시간 재시도로 고치고, "트랜잭션" 절(교착 이유 포함)을 더한다.

바뀌지 않는 것: 0001~0009, `pendingMigrations`, 부팅 경로(`index.ts`, `migrate.ts` CLI), `createPostgresMigrationDatabase`의 3초 `lock_timeout`, `lastPosition` 쿼리.

## 완료 기준

- [x] 새 `migrate.test.ts`: 실패한 마이그레이션만 롤백, outsideTransaction에서 CIC 성공, CIC 중 다른 실행기가 재시도로 기다려 교착 없이 한 실행기만 적용(재시도 대기 함수 주입으로 순서를 만든다),
  재시도 기본값, 최대 재시도 초과 시 실패, 0010이 INVALID 인덱스를 지우고 다시 만든다, 0010이 `CREATE INDEX CONCURRENTLY`로 돈다(오래된 스냅샷을 쥔 채 `pg_stat_progress_create_index` 확인)
- [x] `migrations.test.ts` 스키마 인덱스 목록에 `tasks_user_id_position` 정의 고정
- [x] 변이 8개가 모두 실패한다: 항상 트랜잭션 밖, 항상 트랜잭션 안, 바깥 잠금 없음, 옛 실행기, 0010이 먼저 지우지 않음, 열 순서 반대, unique, outsideTransaction 없음
- [x] 리뷰 변이 2개(목록 읽은 직후 잠금 놓음, 0010 create에서 concurrently 뺌)와 잠금 대기 변이 6개도 실패한다
- [x] bff 전체 테스트(PG+Redis), typecheck, biome 통과
- [ ] PR CI 통과

## 대화 기록

> **사용자**: 회차 하나만 더 진행해보자.

## 작업 로그

- 2026-12-13: 아키텍처 설계(48회차)와 실측.
- 2026-12-13: 구현. `SCHEMA_INDEXES`의 새 항목은 이름순 자리에 둔다. `migrate.test.ts` 4 pass / 0 fail(5회 반복).
  변이 8개(`bun test src/platform/db`, 매번 새 테스트 DB): 원래 코드 17 pass 0 fail, 항상 트랜잭션 밖 1 fail, 항상 트랜잭션 안 9 fail,
  바깥 잠금 없음 1 fail, 옛 실행기 10 fail, 0010이 먼저 지우지 않음 1 fail, 열 순서 반대 2 fail, unique 2 fail, outsideTransaction 없음 8 fail.
  열린 트랜잭션 하나를 둔 채 `lock_timeout` 3초로 CIC를 돌려 3초에 실패하고 `indisvalid = f` 인덱스가 남는 것을 다시 확인했다.
  bff 전체 647 pass / 0 fail(PG 16 + Redis), `tsc --noEmit`·biome·lint:deps 통과.
- 2026-12-13: #185 리뷰 반영. CIC 중 막히는 잠금으로 기다리는 실행기와의 교착을 로컬에서 재현(3회 모두 두 번째 실행기 `deadlock detected`)하고,
  바깥 잠금을 `pg_try_advisory_lock` 1초 간격 재시도로 바꿨다. `migrate.test.ts` 7 pass / 0 fail(5회 반복).
  변이 16개(`bun test src/platform/db`, 매번 새 테스트 DB): 원래 코드 20 pass 0 fail, 기존 8개 1~13 fail, 목록 읽은 직후 잠금 놓음 1 fail,
  0010 create에서 concurrently 뺌 1 fail, 막히는 잠금으로 2 fail, 최대 대기 없음 1 fail, 재시도 한 번 덜 2 fail, 간격 무시 1 fail,
  기본 간격 바꿈 1 fail, try가 항상 성공 3 fail.
  bff 전체 650 pass / 0 fail(PG 16 + Redis), `tsc --noEmit`·biome 통과.
- 2026-12-13: `job-lock.ts`에서 `tryJobLock`·`releaseJobLock`을 `withJobLock`의 JSDoc 위로 옮겨, JSDoc이 다시 `withJobLock`에 붙게 했다(아키텍처 대조 지적).
