import { afterAll } from 'bun:test';
import type { Kysely, RawBuilder } from 'kysely';
import { sql } from 'kysely';
import pg from 'pg';
import { ensureAppLogin } from '#bff/platform/db/app-login';
import type { AuditEvent } from '#bff/platform/db/audit';
import { migrateToLatest } from '#bff/platform/db/migrate';
import { createPostgresDatabase, createPostgresMigrationDatabase, type RequestDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { silentLogger } from '#bff/platform/testing';

/** docker compose(`bun run infra:up`) PostgreSQL 안의 테스트 전용 DB. 없으면 처음 연결할 때 만든다. */
const DEFAULT_PG_TEST_URL = 'postgres://tooday:tooday@127.0.0.1:5432/tooday_test';

/**
 * 테스트용 PostgreSQL URL. 테스트마다 테이블을 TRUNCATE하므로
 * 반드시 버리는 전용 DB를 가리켜야 한다(예: postgres://…/tooday_test).
 */
export const pgTestUrl: string = process.env.PG_TEST_URL ?? DEFAULT_PG_TEST_URL;

const TEST_PG_TIMEOUTS = {
  statementTimeoutMs: 10_000,
  idleInTransactionTimeoutMs: 10_000,
  connectTimeoutMs: 5_000,
  queryResponseTimeoutMs: 30_000,
};

const APP_LOGIN = 'tooday_app_test';

function appLoginUrl(): string {
  const url = new URL(pgTestUrl);
  url.username = APP_LOGIN;
  return url.toString();
}

export const pgAppTestUrl: string = appLoginUrl();

interface TestConnections {
  owner: Kysely<DatabaseSchema>;
  app: RequestDatabase;
}

let shared: Promise<TestConnections> | null = null;

/**
 * 파일 단위로 풀을 닫는다. 열린 연결이 남으면 러너가 끝나지 않는다. 이 모듈은 테스트 파일이
 * import할 때 로드되므로 afterAll이 그 파일의 스코프에 등록된다.
 */
afterAll(async () => {
  const pending = shared;
  shared = null;
  if (pending) {
    const { owner, app } = await pending;
    await Promise.all([owner.destroy(), app.destroy()]);
  }
});

/** 테스트 DB가 없으면 같은 서버의 관리 DB(postgres)로 붙어 만든다. 서버가 없으면 실행 방법을 알려 주며 실패한다. */
async function ensureTestDatabase(url: string): Promise<void> {
  const target = new URL(url);
  const name = decodeURIComponent(target.pathname.slice(1));
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const client = new pg.Client({
    connectionString: admin.toString(),
    connectionTimeoutMillis: TEST_PG_TIMEOUTS.connectTimeoutMs,
  });
  try {
    await client.connect();
  } catch (error) {
    throw new Error(
      `테스트용 PostgreSQL(${target.host})에 연결하지 못했다. 저장소 루트에서 \`bun run infra:up\`으로 띄우거나 PG_TEST_URL을 지정한다.`,
      { cause: error },
    );
  }
  try {
    const { rowCount } = await client.query('select 1 from pg_database where datname = $1', [name]);
    if (!rowCount) await client.query(`create database ${pg.escapeIdentifier(name)}`);
  } finally {
    await client.end();
  }
}

function testConnections(): Promise<TestConnections> {
  shared ??= (async () => {
    await ensureTestDatabase(pgTestUrl);
    const migrator = createPostgresMigrationDatabase({ url: pgTestUrl, timeouts: TEST_PG_TIMEOUTS, logger: silentLogger });
    try {
      await migrateToLatest(migrator, { logger: silentLogger });
    } finally {
      await migrator.destroy();
    }
    const connect = (url: string, poolSize: number) =>
      createPostgresDatabase({ url, poolSize, timeouts: TEST_PG_TIMEOUTS, logger: silentLogger });
    const owner = connect(pgTestUrl, 2);
    await ensureAppLogin(owner, { user: APP_LOGIN, password: decodeURIComponent(new URL(pgTestUrl).password) });
    return { owner, app: connect(pgAppTestUrl, 10) };
  })();
  return shared;
}

export async function ownerDatabase(): Promise<Kysely<DatabaseSchema>> {
  return (await testConnections()).owner;
}

/**
 * 테스트 전용 — 앱 역할(tooday_app)의 권한만 가진 실제 PostgreSQL 풀(여러 연결). 연결은 프로세스에서 함께 쓰고
 * (마이그레이션은 처음 한 번), 테스트 간 격리는 소유자 연결의 TRUNCATE로 한다. 동시 트랜잭션이 별도 세션에서 돌아
 * advisory lock 직렬화 같은 동시성 계약도 검증할 수 있다.
 */
export async function testDatabase(): Promise<RequestDatabase> {
  const { owner, app } = await testConnections();
  await sql`truncate table tasks, projects, refresh_tokens, users, audit_events, web_tickets cascade`.execute(owner);
  return app;
}

export async function storedAuditEvents(): Promise<AuditEvent[]> {
  const db = await ownerDatabase();
  return db
    .selectFrom('audit_events')
    .select(['event', 'user_id as userId', 'request_id as requestId'])
    .orderBy('occurred_at')
    .execute();
}

export async function waitForLockWaiters(db: Kysely<DatabaseSchema>, count: number): Promise<void> {
  for (;;) {
    const { rows } = await sql<{ waiting: number }>`
      select count(*)::int as waiting from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'
    `.execute(db);
    if ((rows[0]?.waiting ?? 0) >= count) return;
    await Bun.sleep(5);
  }
}

async function withFailingTrigger<T>(
  { trigger, message }: { trigger: RawBuilder<unknown>; message: string },
  run: () => Promise<T>,
): Promise<T> {
  const db = await ownerDatabase();
  await sql`
    create function fail_write() returns trigger language plpgsql
    as $$ begin raise exception ${sql.lit(message)}; end $$
  `.execute(db);
  try {
    await sql`create ${trigger} for each row execute function fail_write()`.execute(db);
    return await run();
  } finally {
    await sql`drop function fail_write() cascade`.execute(db);
  }
}

export function withFailingUserUpdate<T>(column: 'password_hash' | 'sessions_valid_after', run: () => Promise<T>): Promise<T> {
  const trigger = sql`trigger fail_write before update of ${sql.ref(column)} on users`;
  return withFailingTrigger({ trigger, message: 'injected users update failure' }, run);
}

export function withFailingAuditInsert<T>(run: () => Promise<T>): Promise<T> {
  const trigger = sql`trigger fail_write before insert on audit_events`;
  return withFailingTrigger({ trigger, message: 'injected audit insert failure' }, run);
}

export function withFailingUserCommit<T>(run: () => Promise<T>): Promise<T> {
  const trigger = sql`constraint trigger fail_write after insert or update or delete on users deferrable initially deferred`;
  return withFailingTrigger({ trigger, message: 'injected commit failure' }, run);
}
