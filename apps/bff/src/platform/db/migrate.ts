import { type Kysely, sql } from 'kysely';
import { Migrator } from 'kysely/migration';
import { DatabaseError } from 'pg';
import { releaseJobLock, tryJobLock } from '#bff/platform/db/job-lock';
import { type AppMigration, type AppMigrationProvider, StaticMigrationProvider } from '#bff/platform/db/migrations';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import type { Logger } from '#bff/platform/logging';

export const MIGRATION_LOCK_NAME = 'migrations';

export interface MigrationLockWait {
  readonly retryIntervalMs: number;
  readonly retries: number;
  readonly sleep: (ms: number) => Promise<void>;
}

export const MIGRATION_LOCK_WAIT: MigrationLockWait = { retryIntervalMs: 1_000, retries: 3_600, sleep: Bun.sleep };

async function acquireMigrationLock(conn: Kysely<DatabaseSchema>, wait: MigrationLockWait): Promise<void> {
  for (let retry = 0; ; retry += 1) {
    if (await tryJobLock(conn, MIGRATION_LOCK_NAME)) return;
    if (retry === wait.retries) {
      throw new Error(`마이그레이션 잠금을 ${wait.retries}번 다시 시도해도 잡지 못했다`);
    }
    await wait.sleep(wait.retryIntervalMs);
  }
}

export interface MigrationYieldRetry {
  readonly waitsMs: readonly number[];
  readonly sleep: (ms: number) => Promise<void>;
}

export const MIGRATION_YIELD_RETRY: MigrationYieldRetry = {
  waitsMs: [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000, 30_000, 30_000],
  sleep: Bun.sleep,
};

const YIELD_AFTER_MS = 400;

const LOCK_NOT_TAKEN: ReadonlySet<string | undefined> = new Set(['55P03', '40P01']);

const isLockNotTaken = (error: unknown): error is DatabaseError =>
  error instanceof DatabaseError && LOCK_NOT_TAKEN.has(error.code);

async function moveAutovacuumAside(db: Kysely<unknown>): Promise<void> {
  const { rows: ownTables } = await sql<{ name: string }>`
    select tablename as name from pg_tables
    where schemaname = current_schema() and pg_has_role(tableowner, 'usage')
    order by tablename
  `.execute(db);
  for (const { name } of ownTables) {
    await sql`lock table ${sql.id(name)} in share update exclusive mode`.execute(db);
  }
}

async function giveUpLocksBeforeRequests(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = ${sql.lit(YIELD_AFTER_MS)}`.execute(db);
}

function yielding(migration: AppMigration): AppMigration {
  if (migration.outsideTransaction) return migration;
  return {
    ...migration,
    up: async (db) => {
      await moveAutovacuumAside(db);
      await giveUpLocksBeforeRequests(db);
      await migration.up(db);
    },
  };
}

/**
 * 버전드 마이그레이션 실행. Migrator가 이력 테이블(kysely_migration)로 적용 여부를 관리하므로
 * 부팅 시 항상 호출해도 안전하다. 마이그레이션은 하나씩 따로 적용한다. `outsideTransaction`이면
 * 트랜잭션 없이, 아니면 자기 트랜잭션 안에서 돈다. 실행 내내 마이그레이션 잠금을 쥐어, 남은 목록을
 * 읽은 뒤 다른 실행기가 끼어들어 다음 마이그레이션이 바뀌지 않게 한다.
 */
export async function migrateToLatest(
  db: Kysely<DatabaseSchema>,
  options: {
    logger: Logger;
    provider?: AppMigrationProvider;
    lockWait?: MigrationLockWait;
    yieldRetry?: MigrationYieldRetry;
  },
): Promise<{ applied: string[] }> {
  const {
    logger,
    provider = new StaticMigrationProvider(),
    lockWait = MIGRATION_LOCK_WAIT,
    yieldRetry = MIGRATION_YIELD_RETRY,
  } = options;
  const definitions = await provider.getMigrations();
  const migrations = Object.fromEntries(Object.entries(definitions).map(([name, migration]) => [name, yielding(migration)]));

  async function applyNext(migrator: Migrator, name: string): Promise<string[]> {
    for (let yields = 0; ; yields += 1) {
      const { error, results = [] } = await migrator.migrateUp({
        disableTransactions: migrations[name]?.outsideTransaction === true,
      });
      if (!error) return results.filter((r) => r.status === 'Success').map((r) => r.migrationName);
      const waitMs = yieldRetry.waitsMs[yields];
      if (waitMs === undefined || !isLockNotTaken(error)) {
        throw error instanceof Error ? error : new Error(String(error));
      }
      logger.warn('migration_yielded', { migration: name, code: error.code, message: error.message, retryInMs: waitMs });
      await yieldRetry.sleep(waitMs);
    }
  }

  return db.connection().execute(async (conn) => {
    const migrator = new Migrator({ db: conn, provider: { getMigrations: async () => migrations } });
    await acquireMigrationLock(conn, lockWait);
    try {
      const pending = (await migrator.getMigrations()).filter((m) => m.executedAt === undefined);
      const applied: string[] = [];
      for (const { name } of pending) applied.push(...(await applyNext(migrator, name)));
      return { applied };
    } finally {
      await releaseJobLock(conn, MIGRATION_LOCK_NAME);
    }
  });
}

/**
 * T057: 이 코드가 아는 마이그레이션 중 DB에 아직 적용되지 않은 이름. 부팅 때 마이그레이션을 돌리지 않는
 * 배포(마이그레이션은 배포 전 Job)에서, 스키마가 코드보다 뒤처졌는지 확인한다.
 * DB에만 있는 더 새로운 마이그레이션(롤링 배포 중 옛 Pod)은 문제 삼지 않는다.
 */
export async function pendingMigrations(db: Kysely<DatabaseSchema>): Promise<string[]> {
  const migrator = new Migrator({ db, provider: new StaticMigrationProvider() });
  const migrations = await migrator.getMigrations();
  return migrations.filter((m) => m.executedAt === undefined).map((m) => m.name);
}
