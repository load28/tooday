import { afterEach, describe, expect, it } from 'bun:test';
import { Kysely, type LogConfig, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import { ensureAppLogin } from '#bff/platform/db/app-login';
import { APP_LOGIN_CONNECTION_LIMIT } from '#bff/platform/db/app-login-accounts';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { ownerDatabase, pgTestUrl } from '#bff/platform/db/testing';

const created: string[] = [];

const singleConnection = (url: string, log?: LogConfig) =>
  new Kysely<DatabaseSchema>({
    dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString: url, max: 1 }) }),
    log,
  });

function newRoleName(): string {
  const name = `tooday_login_${crypto.randomUUID().replaceAll('-', '')}`;
  created.push(name);
  return name;
}

function urlOf(user: string, password: string): string {
  const url = new URL(pgTestUrl);
  url.username = user;
  url.password = password;
  return url.toString();
}

async function queryAs(user: string, password: string, text: string): Promise<unknown[]> {
  const client = new pg.Client({ connectionString: urlOf(user, password) });
  await client.connect();
  try {
    return (await client.query(text)).rows;
  } finally {
    await client.end();
  }
}

async function membershipsOf(user: string): Promise<unknown[]> {
  const { rows } = await sql`
    select roleid::regrole::text as role, admin_option from pg_auth_members where member = ${user}::regrole
  `.execute(await ownerDatabase());
  return rows;
}

async function connectionLimitOf(user: string): Promise<number | undefined> {
  const { rows } = await sql<{ limit: number }>`
    select rolconnlimit as "limit" from pg_roles where rolname = ${user}
  `.execute(await ownerDatabase());
  return rows[0]?.limit;
}

const wrongPassword = { code: '28P01' };

afterEach(async () => {
  const db = await ownerDatabase();
  for (const name of created.splice(0).reverse()) {
    await sql`
      do $$ begin
        drop owned by ${sql.id(name)};
        drop role ${sql.id(name)};
      exception when undefined_object then null;
      end $$
    `.execute(db);
  }
});

describe('ensureAppLogin', () => {
  it('없는 계정을 만들고, 다시 돌리면 새 비밀번호만 통한다', async () => {
    const db = await ownerDatabase();
    const user = newRoleName();

    await ensureAppLogin(db, { user, password: 'first' });
    expect(await queryAs(user, 'first', 'select count(*)::int as n from users where false')).toEqual([{ n: 0 }]);
    await expect(queryAs(user, 'first', 'select 1 from audit_events')).rejects.toMatchObject({ code: '42501' });

    await ensureAppLogin(db, { user, password: 'second' });
    expect(await queryAs(user, 'second', 'select 1 as ok')).toEqual([{ ok: 1 }]);
    await expect(queryAs(user, 'first', 'select 1')).rejects.toMatchObject(wrongPassword);
  });

  it('새 계정에도, 한도가 없거나 다르던 계정에도 같은 연결 한도를 건다', async () => {
    const db = await ownerDatabase();
    const user = newRoleName();

    await ensureAppLogin(db, { user, password: 'first' });
    expect(await connectionLimitOf(user)).toBe(APP_LOGIN_CONNECTION_LIMIT);

    for (const before of [-1, 1]) {
      await sql`alter role ${sql.id(user)} connection limit ${sql.lit(before)}`.execute(db);
      await ensureAppLogin(db, { user, password: 'second' });
      expect(await connectionLimitOf(user)).toBe(APP_LOGIN_CONNECTION_LIMIT);
    }
  });

  it('계정은 자기 연결 한도를 바꾸지 못한다', async () => {
    const db = await ownerDatabase();
    const user = newRoleName();
    await ensureAppLogin(db, { user, password: 'app' });

    await expect(queryAs(user, 'app', `alter role ${user} connection limit -1`)).rejects.toMatchObject({ code: '42501' });
    expect(await connectionLimitOf(user)).toBe(APP_LOGIN_CONNECTION_LIMIT);
  });

  it.each([
    ['superuser 속성', (user: string) => sql`alter role ${sql.id(user)} superuser`],
    ['createrole 속성', (user: string) => sql`alter role ${sql.id(user)} createrole`],
    ['createdb 속성', (user: string) => sql`alter role ${sql.id(user)} createdb`],
    ['replication 속성', (user: string) => sql`alter role ${sql.id(user)} replication`],
    ['bypassrls 속성', (user: string) => sql`alter role ${sql.id(user)} bypassrls`],
    ['다른 역할', (user: string) => sql`grant pg_monitor to ${sql.id(user)}`],
    ['앱 역할을 남에게 줄 권한', (user: string) => sql`grant tooday_app to ${sql.id(user)} with admin option`],
    ['직접 받은 권한', (user: string) => sql`grant select on audit_events to ${sql.id(user)}`],
    ['다른 DB의 접속 권한', (user: string) => sql`grant connect on database postgres to ${sql.id(user)}`],
    ['소유한 스키마', (user: string) => sql`create schema ${sql.id(user)} authorization ${sql.id(user)}`],
  ])('이미 있는 계정이 앱 역할보다 넓으면 거절하고 아무것도 바꾸지 않는다: %s', async (_label, widen) => {
    const db = await ownerDatabase();
    const user = newRoleName();
    await sql`create role ${sql.id(user)} login password 'before'`.execute(db);
    await widen(user).execute(db);
    const memberships = await membershipsOf(user);

    await expect(ensureAppLogin(db, { user, password: 'after' })).rejects.toThrow(user);

    expect(await queryAs(user, 'before', 'select 1 as ok')).toEqual([{ ok: 1 }]);
    expect(await membershipsOf(user)).toEqual(memberships);
  });

  it('슈퍼유저가 아니고 CREATEROLE과 앱 역할의 관리 권한만 있는 소유자도 계정을 만들고 바꾸지만, 자기 자신은 거절한다', async () => {
    const admin = await ownerDatabase();
    const master = newRoleName();
    const user = newRoleName();
    await sql`create role ${sql.id(master)} login createrole password 'master'`.execute(admin);
    await sql`grant tooday_app to ${sql.id(master)} with admin option`.execute(admin);
    const db = singleConnection(urlOf(master, 'master'));
    try {
      await ensureAppLogin(db, { user, password: 'first' });
      await ensureAppLogin(admin, { user, password: 'second' });
      await ensureAppLogin(db, { user, password: 'third' });
      await expect(ensureAppLogin(db, { user: master, password: 'after' })).rejects.toThrow(master);
    } finally {
      await db.destroy();
    }
    expect(await queryAs(user, 'third', 'select 1 as ok')).toEqual([{ ok: 1 }]);
    expect(await queryAs(master, 'master', 'select 1 as ok')).toEqual([{ ok: 1 }]);
  });

  it('비밀번호 원문을 서버로 보내지 않는다', async () => {
    const statements: string[] = [];
    const db = singleConnection(pgTestUrl, ({ query }) => {
      statements.push(JSON.stringify([query.sql, query.parameters]));
    });
    const password = crypto.randomUUID();
    try {
      await ensureAppLogin(db, { user: newRoleName(), password });
    } finally {
      await db.destroy();
    }
    expect(statements.some((statement) => statement.includes('alter role'))).toBe(true);
    expect(statements.filter((statement) => statement.includes(password))).toEqual([]);
  });
});
