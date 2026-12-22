import { type Kysely, sql } from 'kysely';
import type { APP_LOGINS } from '#bff/platform/db/app-login';
import type { DatabaseSchema } from '#bff/platform/db/schema';

type AppLoginName = (typeof APP_LOGINS)[number];

const SESSION_END_TIMEOUT_MS = 5_000;

export async function blockAppLogin(db: Kysely<DatabaseSchema>, user: AppLoginName): Promise<{ endedSessions: number }> {
  await sql`alter role ${sql.id(user)} nologin`.execute(db);
  await sql`grant ${sql.id(user)} to current_user`.execute(db);
  const { rows } = await sql<{ ended: boolean }>`
    select pg_terminate_backend(pid, ${sql.lit(SESSION_END_TIMEOUT_MS)}) as ended
    from pg_stat_activity where usename = ${user}
  `.execute(db);
  const remaining = rows.filter(({ ended }) => !ended).length;
  if (remaining > 0) throw new Error(`${user}의 세션 ${remaining}개가 끝나지 않았다`);
  return { endedSessions: rows.length };
}

export async function dropAppLogin(db: Kysely<DatabaseSchema>, user: AppLoginName): Promise<{ endedSessions: number }> {
  const blocked = await blockAppLogin(db, user);
  await db.transaction().execute(async (tx) => {
    await sql`drop owned by ${sql.id(user)}`.execute(tx);
    await sql`drop role ${sql.id(user)}`.execute(tx);
  });
  return blocked;
}
