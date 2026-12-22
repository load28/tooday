import { afterEach, describe, expect, it } from 'bun:test';
import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import { ensureAppLogin } from '#bff/platform/db/app-login';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { ownerDatabase, pgTestUrl } from '#bff/platform/db/testing';

const created: string[] = [];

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

  it.each([
    ['createdb 속성', (user: string) => sql`alter role ${sql.id(user)} createdb`],
    ['다른 역할', (user: string) => sql`grant pg_monitor to ${sql.id(user)}`],
    ['직접 받은 권한', (user: string) => sql`grant select on audit_events to ${sql.id(user)}`],
  ])('이미 있는 계정에 %s이 있으면 거절하고 아무것도 바꾸지 않는다', async (_label, widen) => {
    const db = await ownerDatabase();
    const user = newRoleName();
    await sql`create role ${sql.id(user)} login password 'before'`.execute(db);
    await widen(user).execute(db);

    await expect(ensureAppLogin(db, { user, password: 'after' })).rejects.toThrow(user);

    expect(await queryAs(user, 'before', 'select 1 as ok')).toEqual([{ ok: 1 }]);
    const { rows } = await sql`
      select from pg_auth_members where roleid = 'tooday_app'::regrole and member = ${user}::regrole
    `.execute(db);
    expect(rows).toHaveLength(0);
  });

  it('소유자 계정은 거절하고 비밀번호를 바꾸지 않는다', async () => {
    const db = await ownerDatabase();
    const { username, password } = new URL(pgTestUrl);
    await expect(ensureAppLogin(db, { user: username, password: 'after' })).rejects.toThrow(username);
    expect(await queryAs(username, decodeURIComponent(password), 'select 1 as ok')).toEqual([{ ok: 1 }]);
  });

  it('슈퍼유저가 아니고 CREATEROLE과 앱 역할의 관리 권한만 있는 소유자도 계정을 만들고 비밀번호를 바꾼다', async () => {
    const admin = await ownerDatabase();
    const master = newRoleName();
    const user = newRoleName();
    await sql`create role ${sql.id(master)} login createrole password 'master'`.execute(admin);
    await sql`grant tooday_app to ${sql.id(master)} with admin option`.execute(admin);
    const db = new Kysely<DatabaseSchema>({
      dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString: urlOf(master, 'master'), max: 1 }) }),
    });
    try {
      await ensureAppLogin(db, { user, password: 'first' });
      await ensureAppLogin(db, { user, password: 'second' });
      await expect(ensureAppLogin(db, { user: master, password: 'after' })).rejects.toThrow(master);
    } finally {
      await db.destroy();
    }
    expect(await queryAs(user, 'second', 'select 1 as ok')).toEqual([{ ok: 1 }]);
    expect(await queryAs(master, 'master', 'select 1 as ok')).toEqual([{ ok: 1 }]);
  });

  it('비밀번호 원문을 서버로 보내지 않는다', async () => {
    const statements: string[] = [];
    const db = new Kysely<DatabaseSchema>({
      dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString: pgTestUrl, max: 1 }) }),
      log: ({ query }) => statements.push(JSON.stringify([query.sql, query.parameters])),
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
