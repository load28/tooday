import { afterAll } from 'bun:test';
import { migrateToLatest } from '@bff/platform/db/migrate';
import { createPgliteDatabase } from '@bff/platform/db/pglite';
import { createPostgresDatabase, createPostgresMigrationDatabase } from '@bff/platform/db/postgres';
import type { DatabaseSchema } from '@bff/platform/db/schema';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';

let shared: Promise<Kysely<DatabaseSchema>> | null = null;
let sharedPg: Promise<Kysely<DatabaseSchema>> | null = null;

/**
 * 실제 PostgreSQL 통합 테스트용 URL. 테스트마다 테이블을 TRUNCATE하므로
 * 반드시 버리는 전용 DB를 가리켜야 한다(예: postgres://…/tooday_test).
 */
export const pgTestUrl: string | null = process.env.PG_TEST_URL ?? null;

const TEST_PG_TIMEOUTS = { statementTimeoutMs: 10_000, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 5_000 };

/**
 * 파일 단위로 PGlite를 닫는다. 닫지 않고 끝나면 bun 1.3.x 러너가 실패 0건이어도 exit 99로 끝난다
 * (살아 있는 WASM Postgres 인스턴스가 종료 단계에서 비정상 종료로 잡힘). 이 모듈은 테스트 파일이
 * import할 때 로드되므로 afterAll이 그 파일의 스코프에 등록된다.
 */
afterAll(async () => {
  const pending = shared;
  shared = null;
  if (pending) await (await pending).destroy();
  const pendingPg = sharedPg;
  sharedPg = null;
  if (pendingPg) await (await pendingPg).destroy();
});

/**
 * 테스트 전용 — PGlite 부팅(WASM 초기화)이 수 초라 프로세스당 인스턴스 하나를
 * 공유하고, 테스트 간 격리는 TRUNCATE로 한다.
 */
export async function testDatabase(): Promise<Kysely<DatabaseSchema>> {
  shared ??= (async () => {
    const db = await createPgliteDatabase('memory://');
    await migrateToLatest(db);
    return db;
  })();
  const db = await shared;
  await sql`truncate table tasks, projects, refresh_tokens, users cascade`.execute(db);
  return db;
}

/**
 * 테스트 전용 — 실제 PostgreSQL 풀(여러 연결). PGlite와 달리 동시 트랜잭션이 별도 세션에서 돌아
 * advisory lock 직렬화 같은 동시성 계약을 검증할 수 있다. pgTestUrl이 있을 때만 호출한다.
 */
export async function testPostgresDatabase(): Promise<Kysely<DatabaseSchema>> {
  if (!pgTestUrl) throw new Error('testPostgresDatabase()는 PG_TEST_URL이 설정됐을 때만 호출할 수 있다.');
  const url = pgTestUrl;
  sharedPg ??= (async () => {
    const migrator = createPostgresMigrationDatabase({ url, timeouts: TEST_PG_TIMEOUTS });
    try {
      await migrateToLatest(migrator);
    } finally {
      await migrator.destroy();
    }
    return createPostgresDatabase({ url, poolSize: 10, timeouts: TEST_PG_TIMEOUTS });
  })();
  const db = await sharedPg;
  await sql`truncate table tasks, projects, refresh_tokens, users cascade`.execute(db);
  return db;
}
