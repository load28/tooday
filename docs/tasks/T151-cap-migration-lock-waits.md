# T151 — 마이그레이션 연결의 잠금 대기에 상한

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

`createPostgresMigrationDatabase`(`apps/bff/src/platform/db/postgres.ts:42`)는 statement_timeout만 0으로 두고
lock_timeout은 두지 않는다. PostgreSQL 기본값 0은 잠금을 끝없이 기다린다는 뜻이다. 이 함수는 배포 Job(`apps/bff/src/migrate.ts`),
부팅 검사(`apps/bff/src/index.ts:42`), 테스트 DB 셋업이 모두 지난다.

DDL은 ACCESS EXCLUSIVE 잠금을 잡는다. 이 잠금은 ACCESS SHARE와도 충돌한다(PostgreSQL 16 문서 explicit-locking).
그래서 긴 읽기 트랜잭션이 테이블을 쥐고 있으면 DDL이 기다리고, 그동안 그 테이블의 평범한 SELECT도 DDL 뒤에 줄을 선다.
로컬 PG16 실험(아키텍처 노트): 4초 쥔 읽기 뒤 ALTER가 기다리는 동안 다른 세션 SELECT가 3.0초 기다렸다. ALTER에 lock_timeout
1초를 주면 0.8초 만에 풀렸다.

## 작업 내용

마이그레이션 연결에만 lock_timeout 3초를 둔다.

- `postgres.ts`: 내보내지 않는 `databaseFromPool(config)`와 `MIGRATION_LOCK_TIMEOUT_MS = 3_000`을 둔다.
  `createPostgresDatabase`는 `databaseFromPool(buildPoolConfig(options))`, `createPostgresMigrationDatabase`는
  `buildPoolConfig` 결과에 `lock_timeout`을 더해 `databaseFromPool`에 넘긴다. 기존 JSDoc을 사실에 맞게 고친다.
- `postgres.test.ts`: 마이그레이션 연결의 `show lock_timeout`이 `3s`이고, 다른 트랜잭션이 `tasks`에 ACCESS SHARE를 쥔 동안
  `lock table tasks in access exclusive mode`가 55P03(lock_not_available)으로 거부되는지 본다.
- `docs/conventions/db-migrations.md` "적용 경로"에 3초, 줄 서는 이유, 넘으면 롤백되고 Job이 다시 돈다는 한 줄을 넣는다.

근거:
- PostgreSQL 16 runtime-config-client `lock_timeout`: 잠금을 기다리는 문장을 정해진 시간 뒤 끊는다. postgresql.conf에 두면
  모든 세션에 걸려 권하지 않는다고 적혀 있어 세션 단위로 둔다.
- node-postgres 8.23.1은 `lock_timeout`을 연결 시작 파라미터로 보낸다(`connection-parameters.js:122`, `client.js:561`).
  값이 0이면 보내지 않는다. @types/pg `ClientConfig`에 `lock_timeout?: number`가 있다.
- Kysely `PostgresAdapter.acquireMigrationLock`은 advisory lock 문장에만 `set_config('lock_timeout', …, true)`로 자기 값을
  쓴다. 그래서 이 세션 값은 동시 마이그레이션 직렬화를 끊지 않는다.
- k8s JobSpec `backoffLimit`: 실패로 표시하기 전 재시도 횟수. `deploy/k8s/base/bff-migrate-job.yaml`은 3이다.

값 3초는 판단값이다. 앱 statement_timeout 기본 10초보다 작아 줄 선 앱 문장이 끊기지 않고, 앱 트랜잭션(밀리초)보다 충분히 크다.

바뀌지 않는 것: 앱 요청 경로의 풀 설정(`PgTimeoutsConfig`, `buildPoolConfig`), API, 화면.

## 완료 기준

- [x] 마이그레이션 연결이 다른 트랜잭션의 잠금을 3초 뒤 55P03으로 포기한다
- [x] 변이: lock_timeout 줄 제거, 상수 0, 상수 60_000 — 각각 테스트가 실패한다
- [x] bff typecheck, `biome check`, bff 전체 테스트 통과(PG_TEST_URL)

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> [중략]
>
> **사용자**: 주간한고 70프로까지 회차를 진행하자

## 작업 로그

- 2026-12-13: 아키텍처 설계(36회차). 초안 diff를 origin/main 218c385에 `git apply --check`로 확인했다.
- 2026-12-13: 구현. 초안 diff를 그대로 적용했다. 변이 3개는 각각 새 테스트 1개가 실패했다: lock_timeout 줄 제거(`0`),
  상수 0(pg가 보내지 않아 `0`), 상수 60_000(`1min`). `show` 검사를 뺀 채 줄을 제거해도 잠금 요청이 끝없이 기다려 테스트가
  10초 타임아웃으로 실패했다. bff typecheck, `biome check`(2파일), bff 전체 테스트 626개 중 594 pass / 32 skip(Redis) / 0 fail
  (PG16 로컬, 이 작업 전용 테스트 DB).
- 2026-12-13: 리뷰 반영. 앱 연결 테스트에 `show lock_timeout`이 `0`인지 보는 단언을 더했다. `lock_timeout`을 공통
  `databaseFromPool`로 옮기는 변이가 이 단언으로 실패한다. `db-migrations.md` 문장의 대상을 PostgreSQL 문서 표현대로 테이블·인덱스·행 등 데이터베이스 객체의 잠금으로 밝히고,
  Kysely의 마이그레이션 잠금은 Kysely가 정한 시간(1시간)까지 기다린다고 적었다.
