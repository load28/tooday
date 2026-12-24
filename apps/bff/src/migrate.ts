/**
 * T057: 마이그레이션 전용 진입점 — 배포 전 쿠버네티스 Job(Argo CD Sync 훅(sync wave 0))이 한 번 돌린다.
 * DATABASE_URL(표의 소유자)로 붙어 적용한 뒤 APP_DATABASE_URL의 로그인 계정을 맞춘다. 다른 설정(JWT 시크릿 등)은 요구하지 않는다.
 * 성공하면 0, 실패하면 1로 끝난다.
 */
import { loadAppLogin, loadDatabaseUrl } from '#bff/platform/config/database';
import { ensureAppLogin, limitExistingAppLogins, serverMaxConnections } from '#bff/platform/db/app-login';
import { APP_LOGIN_CONNECTION_LIMIT } from '#bff/platform/db/app-login-accounts';
import { migrateToLatest } from '#bff/platform/db/migrate';
import { createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
import { errorMessage } from '#bff/platform/logging';
import { startProcessLogger } from '#bff/platform/process-start';

const logger = startProcessLogger();
const url = loadDatabaseUrl();
const appLogin = loadAppLogin();
const db = createPostgresMigrationDatabase({
  url,
  timeouts: { statementTimeoutMs: 0, idleInTransactionTimeoutMs: 60_000, connectTimeoutMs: 10_000 },
  logger,
});
try {
  const { applied } = await migrateToLatest(db, { logger });
  logger.info('migrations_applied', { applied });
  if (appLogin) {
    await ensureAppLogin(db, appLogin);
    await limitExistingAppLogins(db);
    logger.info('app_login_ready', {
      user: appLogin.user,
      connectionLimit: APP_LOGIN_CONNECTION_LIMIT,
      maxConnections: await serverMaxConnections(db),
    });
  }
} catch (error) {
  logger.error('migrations_failed', { message: errorMessage(error) });
  process.exitCode = 1;
} finally {
  await db.destroy();
}
