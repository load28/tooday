import { StaticMigrationProvider } from '@bff/platform/db/migrations';
import type { DatabaseSchema } from '@bff/platform/db/schema';
import type { Kysely } from 'kysely';
import { Migrator } from 'kysely/migration';

/**
 * 버전드 마이그레이션 실행. Migrator가 이력 테이블(kysely_migration)과
 * 잠금 테이블로 적용 여부·동시 실행을 관리하므로 부팅 시 항상 호출해도 안전하다.
 */
export async function migrateToLatest(db: Kysely<DatabaseSchema>): Promise<{ applied: string[] }> {
  const migrator = new Migrator({ db, provider: new StaticMigrationProvider() });
  const { error, results } = await migrator.migrateToLatest();
  if (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
  return { applied: (results ?? []).filter((r) => r.status === 'Success').map((r) => r.migrationName) };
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
