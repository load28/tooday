import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import { type Kysely, sql } from 'kysely';
import { APP_LOGIN_CONNECTION_LIMIT, APP_LOGINS } from '#bff/platform/db/app-login-accounts';
import type { DatabaseSchema } from '#bff/platform/db/schema';

export interface AppLogin {
  readonly user: string;
  readonly password: string;
}

const SCRAM_ITERATIONS = 4096;
const SCRAM_SALT_BYTES = 16;
const SCRAM_KEY_BYTES = 32;

function scramVerifier(password: string): string {
  const salt = randomBytes(SCRAM_SALT_BYTES);
  const saltedPassword = pbkdf2Sync(password, salt, SCRAM_ITERATIONS, SCRAM_KEY_BYTES, 'sha256');
  const hmac = (text: string) => createHmac('sha256', saltedPassword).update(text).digest();
  const storedKey = createHash('sha256').update(hmac('Client Key')).digest('base64');
  return `SCRAM-SHA-256$${SCRAM_ITERATIONS}:${salt.toString('base64')}$${storedKey}:${hmac('Server Key').toString('base64')}`;
}

async function assertOnlyAppRole(db: Kysely<DatabaseSchema>, user: string): Promise<void> {
  const { rows } = await sql<{ onlyAppRole: boolean }>`
    select not (r.rolsuper or r.rolcreaterole or r.rolcreatedb or r.rolreplication or r.rolbypassrls)
      and array(select distinct m.roleid::regrole::text from pg_auth_members m where m.member = r.oid) = array['tooday_app']
      and not exists (select from pg_auth_members m where m.member = r.oid and m.admin_option)
      and not exists (
        select from pg_shdepend d where d.refclassid = 'pg_authid'::regclass and d.refobjid = r.oid
      ) as "onlyAppRole"
    from pg_roles r where r.rolname = ${user}
  `.execute(db);
  if (rows[0]?.onlyAppRole !== true) {
    throw new Error(`앱의 로그인 계정(${user})은 역할 tooday_app에만 속하고 다른 권한이나 소유가 없어야 한다`);
  }
}

export async function ensureAppLogin(db: Kysely<DatabaseSchema>, { user, password }: AppLogin): Promise<void> {
  await db.transaction().execute(async (tx) => {
    const { rows } = await sql`select from pg_roles where rolname = ${user}`.execute(tx);
    if (rows.length === 0) await sql`create role ${sql.id(user)}`.execute(tx);
    await sql`grant tooday_app to ${sql.id(user)}`.execute(tx);
    await assertOnlyAppRole(tx, user);
    await sql`
      alter role ${sql.id(user)} login
        connection limit ${sql.lit(APP_LOGIN_CONNECTION_LIMIT)}
        password ${sql.lit(scramVerifier(password))}
    `.execute(tx);
  });
}

export async function limitExistingAppLogins(db: Kysely<DatabaseSchema>): Promise<void> {
  const { rows } = await sql<{ user: string }>`
    select rolname as "user" from pg_roles
    where rolname in (${sql.join(APP_LOGINS)}) and rolconnlimit <> ${APP_LOGIN_CONNECTION_LIMIT}
  `.execute(db);
  for (const { user } of rows) {
    await sql`alter role ${sql.id(user)} connection limit ${sql.lit(APP_LOGIN_CONNECTION_LIMIT)}`.execute(db);
  }
}

export async function serverMaxConnections(db: Kysely<DatabaseSchema>): Promise<number | undefined> {
  const { rows } = await sql<{ maxConnections: number }>`
    select current_setting('max_connections')::int as "maxConnections"
  `.execute(db);
  return rows[0]?.maxConnections;
}
