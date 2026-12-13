import type { Kysely } from 'kysely';
import { Migrator } from 'kysely/migration';
import { releaseJobLock, tryJobLock } from '#bff/platform/db/job-lock';
import { type AppMigrationProvider, StaticMigrationProvider } from '#bff/platform/db/migrations';
import type { DatabaseSchema } from '#bff/platform/db/schema';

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

/**
 * 버전드 마이그레이션 실행. Migrator가 이력 테이블(kysely_migration)로 적용 여부를 관리하므로
 * 부팅 시 항상 호출해도 안전하다. 마이그레이션은 하나씩 따로 적용한다. `outsideTransaction`이면
 * 트랜잭션 없이, 아니면 자기 트랜잭션 안에서 돈다. 실행 내내 마이그레이션 잠금을 쥐어, 남은 목록을
 * 읽은 뒤 다른 실행기가 끼어들어 다음 마이그레이션이 바뀌지 않게 한다.
 */
export async function migrateToLatest(
  db: Kysely<DatabaseSchema>,
  options: { provider?: AppMigrationProvider; lockWait?: MigrationLockWait } = {},
): Promise<{ applied: string[] }> {
  const { provider = new StaticMigrationProvider(), lockWait = MIGRATION_LOCK_WAIT } = options;
  return db.connection().execute(async (conn) => {
    const migrator = new Migrator({ db: conn, provider });
    await acquireMigrationLock(conn, lockWait);
    try {
      const definitions = await provider.getMigrations();
      const pending = (await migrator.getMigrations()).filter((m) => m.executedAt === undefined);
      const applied: string[] = [];
      for (const { name } of pending) {
        const { error, results } = await migrator.migrateUp({
          disableTransactions: definitions[name]?.outsideTransaction === true,
        });
        if (error) {
          throw error instanceof Error ? error : new Error(String(error));
        }
        applied.push(...(results ?? []).filter((r) => r.status === 'Success').map((r) => r.migrationName));
      }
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
