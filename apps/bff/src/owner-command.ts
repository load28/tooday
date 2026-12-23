import type { Kysely } from 'kysely';
import * as v from 'valibot';
import { loadAppLogin, loadDatabaseUrl } from '#bff/platform/config/database';
import { APP_LOGINS, type AppLoginName } from '#bff/platform/db/app-login-accounts';
import { blockAppLogin, dropAppLogin } from '#bff/platform/db/close-app-login';
import { createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { errorMessage } from '#bff/platform/logging';
import { startProcessLogger } from '#bff/platform/process-start';
import { logSecurityEvent } from '#bff/platform/security-events';

const Command = v.union([
  v.strictTuple([v.literal('audit-events'), v.pipe(v.string(), v.uuid(), v.toLowerCase())]),
  v.strictTuple([v.literal('block-app-login'), v.picklist(APP_LOGINS)]),
  v.strictTuple([v.literal('drop-app-login'), v.picklist(APP_LOGINS)]),
]);
type Command = v.InferOutput<typeof Command>;

const logger = startProcessLogger();
const command = v.safeParse(Command, process.argv.slice(2));
if (!command.success) {
  const logins = APP_LOGINS.join('|');
  logger.error('owner_command_usage', {
    usage: `audit-events <USER_ID> | block-app-login <${logins}> | drop-app-login <${logins}>`,
  });
  process.exit(1);
}

async function readAuditEvents(db: Kysely<DatabaseSchema>, userId: string): Promise<void> {
  const events = await db
    .selectFrom('audit_events')
    .select(['occurred_at', 'event', 'request_id'])
    .where('user_id', '=', userId)
    .orderBy('occurred_at')
    .execute();
  for (const { occurred_at, event, request_id } of events) {
    logger.info('audit_event', { occurredAt: occurred_at.toISOString(), event, requestId: request_id });
  }
  logSecurityEvent(logger, 'audit_events_read_by_operator', { userId, count: events.length });
}

async function blockLogin(db: Kysely<DatabaseSchema>, user: AppLoginName): Promise<void> {
  const { endedSessions } = await blockAppLogin(db, user);
  logSecurityEvent(logger, 'app_login_blocked_by_operator', { user, endedSessions });
}

async function dropLogin(db: Kysely<DatabaseSchema>, user: AppLoginName): Promise<void> {
  if (loadAppLogin()?.user === user) {
    throw new Error(`${user}는 앱의 비밀(bff-secrets)이 가리키는 계정이다. 앱을 다른 계정으로 옮긴 뒤 지운다`);
  }
  const { endedSessions } = await dropAppLogin(db, user);
  logSecurityEvent(logger, 'app_login_dropped_by_operator', { user, endedSessions });
}

function run(db: Kysely<DatabaseSchema>, [name, target]: Command): Promise<void> {
  switch (name) {
    case 'audit-events':
      return readAuditEvents(db, target);
    case 'block-app-login':
      return blockLogin(db, target);
    case 'drop-app-login':
      return dropLogin(db, target);
  }
}

const db = createPostgresMigrationDatabase({
  url: loadDatabaseUrl(),
  timeouts: { statementTimeoutMs: 0, idleInTransactionTimeoutMs: 60_000, connectTimeoutMs: 10_000 },
  logger,
});
try {
  await run(db, command.output);
} catch (error) {
  logger.error('owner_command_failed', { command: command.output[0], message: errorMessage(error) });
  process.exitCode = 1;
} finally {
  await db.destroy();
}
