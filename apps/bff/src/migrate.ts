/**
 * T057: 마이그레이션 전용 진입점 — 배포 전 쿠버네티스 Job(Argo CD Sync 훅(sync wave 0))이 한 번 돌린다.
 * DB만 쓰므로 DATABASE_URL 외 설정(JWT 시크릿 등)을 요구하지 않는다. 성공하면 0, 실패하면 1로 끝난다.
 */
import { loadAppLogin, loadDatabaseUrl } from '#bff/platform/config';
import { ensureAppLogin } from '#bff/platform/db/app-login';
import { migrateToLatest } from '#bff/platform/db/migrate';
import { createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
import { errorMessage } from '#bff/platform/logging';
import { startProcessLogger } from '#bff/platform/process-start';

const logger = startProcessLogger();
const appLogin = loadAppLogin();
const db = createPostgresMigrationDatabase({
  url: loadDatabaseUrl(),
  timeouts: { statementTimeoutMs: 0, idleInTransactionTimeoutMs: 60_000, connectTimeoutMs: 10_000 },
  logger,
});
try {
  const { applied } = await migrateToLatest(db);
  logger.info('migrations_applied', { applied });
  if (appLogin) {
    await ensureAppLogin(db, appLogin);
    logger.info('app_login_ready', { user: appLogin.user });
  }
} catch (error) {
  logger.error('migrations_failed', { message: errorMessage(error) });
  process.exitCode = 1;
} finally {
  await db.destroy();
}
