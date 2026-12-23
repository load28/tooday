import { type Kysely, sql } from 'kysely';
import type { AppLoginName } from '#bff/platform/db/app-login-accounts';
import type { DatabaseSchema } from '#bff/platform/db/schema';

const DENY_LOGIN_ATTEMPTS = 10;
const SESSION_END_TIMEOUT_MS = 5_000;

async function denyLogin(db: Kysely<DatabaseSchema>, user: AppLoginName, attempts = DENY_LOGIN_ATTEMPTS): Promise<void> {
  try {
    await sql`
      do $$ begin
        perform pg_terminate_backend(pid) from pg_stat_activity where usename = ${sql.lit(user)};
        alter role ${sql.id(user)} nologin;
      end $$
    `.execute(db);
  } catch (error) {
    if (attempts === 1) throw error;
    await denyLogin(db, user, attempts - 1);
  }
}

export async function blockAppLogin(db: Kysely<DatabaseSchema>, user: AppLoginName): Promise<{ endedSessions: number }> {
  const sessions = sql`from pg_stat_activity where usename = ${user}`;
  await sql`grant ${sql.id(user)} to current_user`.execute(db);
  const open = await sql`select pid ${sessions}`.execute(db);
  await denyLogin(db, user);
  await sql`select pg_terminate_backend(pid, ${sql.lit(SESSION_END_TIMEOUT_MS)}) ${sessions}`.execute(db);
  const remaining = await sql`select pid ${sessions}`.execute(db);
  if (remaining.rows.length > 0) {
    throw new Error(`${user}의 세션 ${remaining.rows.length}개가 남아 있다. 같은 명령을 다시 실행한다`);
  }
  return { endedSessions: open.rows.length };
}

export async function dropAppLogin(db: Kysely<DatabaseSchema>, user: AppLoginName): Promise<{ endedSessions: number }> {
  const blocked = await blockAppLogin(db, user);
  await sql`drop owned by ${sql.id(user)}`.execute(db);
  await sql`drop role ${sql.id(user)}`.execute(db);
  return blocked;
}
