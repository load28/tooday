import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { sql } from 'kysely';
import pg from 'pg';
import { ensureAppLogin } from '#bff/platform/db/app-login';
import { ownerDatabase, pgAppTestUrl, pgTestUrl, storedAuditEvents, testDatabase } from '#bff/platform/db/testing';

const USER = '0190a000-0000-7000-8000-00000000000a';
const OTHER = '0190a000-0000-7000-8000-00000000000b';
const MASTER = 'tooday_owner_command_test';
const leaked = 'tooday_app_1';
const current = 'tooday_app_2';

const urlOf = (user: string, password: string): string => {
  const url = new URL(pgTestUrl);
  url.username = user;
  url.password = password;
  return url.toString();
};

async function run(args: readonly string[], env: Record<string, string> = {}) {
  const child = Bun.spawn(['bun', 'src/owner-command.ts', ...args], {
    cwd: `${import.meta.dir}/..`,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      DATABASE_URL: pgTestUrl,
      APP_DATABASE_URL: urlOf(current, 'current'),
      ...env,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  const logs = `${stdout}${stderr}`
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { exitCode, logs: logs.map(({ timestamp, time, instance, ...rest }) => rest) };
}

const connectAs = async (user: string, password: string): Promise<pg.Client> => {
  const client = new pg.Client({ connectionString: urlOf(user, password) });
  client.on('error', () => {});
  await client.connect();
  return client;
};

const canConnect = async (user: string, password: string): Promise<boolean> => {
  try {
    await (await connectAs(user, password)).end();
    return true;
  } catch {
    return false;
  }
};

const canLogIn = async (user: string): Promise<unknown[]> => {
  const { rows } = await sql`select rolcanlogin from pg_roles where rolname = ${user}`.execute(await ownerDatabase());
  return rows;
};

const dropRoles = async () => {
  const db = await ownerDatabase();
  for (const role of [leaked, current, MASTER]) {
    await sql`select pg_terminate_backend(pid, 5000) from pg_stat_activity where usename = ${role}`.execute(db);
    await sql`
      do $$ begin
        drop owned by ${sql.id(role)};
        drop role ${sql.id(role)};
      exception when undefined_object then null;
      end $$
    `.execute(db);
  }
};

describe('소유자 운영 명령', () => {
  beforeEach(async () => {
    await testDatabase();
    await dropRoles();
  });
  afterEach(dropRoles);

  describe('audit-events', () => {
    beforeEach(async () => {
      const db = await ownerDatabase();
      await db
        .insertInto('audit_events')
        .values([
          { id: crypto.randomUUID(), event: 'auth_logout_all', user_id: USER, request_id: 'r2', occurred_at: new Date(2_000) },
          { id: crypto.randomUUID(), event: 'auth_signup', user_id: USER, request_id: null, occurred_at: new Date(1_000) },
          { id: crypto.randomUUID(), event: 'auth_signup', user_id: OTHER, request_id: 'r3', occurred_at: new Date(1_500) },
        ])
        .execute();
    });

    it.each([USER, USER.toUpperCase()])('한 사용자의 기록만 시간순으로 찍는다: %s', async (id) => {
      const stored = await storedAuditEvents();
      const { exitCode, logs } = await run(['audit-events', id]);
      expect(logs).toEqual([
        { level: 'info', message: 'audit_event', occurredAt: '1970-01-01T00:00:01.000Z', event: 'auth_signup', requestId: null },
        {
          level: 'info',
          message: 'audit_event',
          occurredAt: '1970-01-01T00:00:02.000Z',
          event: 'auth_logout_all',
          requestId: 'r2',
        },
        { level: 'warn', message: 'audit_events_read_by_operator', category: 'security', userId: USER, count: 2 },
      ]);
      expect(exitCode).toBe(0);
      expect(await storedAuditEvents()).toEqual(stored);
    });

    it('비밀번호가 다르면 1로 끝난다', async () => {
      const { username } = new URL(pgTestUrl);
      const { exitCode, logs } = await run(['audit-events', USER], { DATABASE_URL: urlOf(username, 'wrong') });
      expect(exitCode).toBe(1);
      expect(logs).toEqual([
        {
          level: 'error',
          message: 'owner_command_failed',
          command: 'audit-events',
          field_message: `password authentication failed for user "${username}"`,
        },
      ]);
    });

    it('앱의 계정으로는 읽지 못한다', async () => {
      const { exitCode, logs } = await run(['audit-events', USER], { DATABASE_URL: pgAppTestUrl });
      expect(exitCode).toBe(1);
      expect(logs).toEqual([
        {
          level: 'error',
          message: 'owner_command_failed',
          command: 'audit-events',
          field_message: 'permission denied for table audit_events',
        },
      ]);
    });
  });

  describe('앱의 로그인 계정', () => {
    const owners = [
      { owner: '테스트 서버의 소유자', master: false },
      { owner: '슈퍼유저가 아니고 CREATEROLE만 있는 소유자', master: true },
    ];

    async function createLogins(master: boolean): Promise<string> {
      const db = await ownerDatabase();
      if (master) {
        await sql`create role ${sql.id(MASTER)} login createrole password 'master'`.execute(db);
        await sql`grant tooday_app to ${sql.id(MASTER)} with admin option`.execute(db);
        for (const user of [leaked, current]) {
          await sql`create role ${sql.id(user)}`.execute(db);
          await sql`grant ${sql.id(user)} to ${sql.id(MASTER)} with admin true, inherit false, set false`.execute(db);
        }
      }
      await ensureAppLogin(db, { user: leaked, password: 'leaked' });
      await ensureAppLogin(db, { user: current, password: 'current' });
      return master ? urlOf(MASTER, 'master') : pgTestUrl;
    }

    it.each(owners)('drop-app-login은 열린 연결을 끊고 계정을 지운다: $owner', async ({ master }) => {
      const DATABASE_URL = await createLogins(master);
      const attacker = await connectAs(leaked, 'leaked');
      const working = await connectAs(current, 'current');

      const { exitCode, logs } = await run(['drop-app-login', leaked], { DATABASE_URL });

      expect(logs).toEqual([
        { level: 'warn', message: 'app_login_dropped_by_operator', category: 'security', user: leaked, endedSessions: 1 },
      ]);
      expect(exitCode).toBe(0);
      await expect(attacker.query('select 1')).rejects.toThrow();
      expect(await canLogIn(leaked)).toEqual([]);
      expect((await working.query('select count(*)::int as n from users')).rows).toEqual([{ n: 0 }]);
      await working.end();
      await ensureAppLogin(await ownerDatabase(), { user: leaked, password: 'again' });
      expect(await canConnect(leaked, 'again')).toBe(true);
    });

    it('drop-app-login은 샌 계정이 만들어 둔 것도 지운다', async () => {
      await createLogins(false);
      const attacker = await connectAs(leaked, 'leaked');
      await attacker.query('select lo_create(0)');
      await attacker.query('alter default privileges grant select on tables to public');
      expect(await run(['drop-app-login', leaked])).toMatchObject({ exitCode: 0 });
    });

    it('drop-app-login은 앱의 비밀이 가리키는 계정이면 아무것도 하지 않는다', async () => {
      await createLogins(false);
      const working = await connectAs(current, 'current');
      const { exitCode, logs } = await run(['drop-app-login', current]);
      expect(exitCode).toBe(1);
      expect(logs).toEqual([
        {
          level: 'error',
          message: 'owner_command_failed',
          command: 'drop-app-login',
          field_message: `${current}는 앱의 비밀(bff-secrets)이 가리키는 계정이다. 앱을 다른 계정으로 옮긴 뒤 지운다`,
        },
      ]);
      expect((await working.query('select 1 as ok')).rows).toEqual([{ ok: 1 }]);
      await working.end();
      expect(await canConnect(current, 'current')).toBe(true);
    });

    it.each(owners)('block-app-login은 로그인을 막고 열린 연결을 끊으며, 다음 배포가 다시 연다: $owner', async ({ master }) => {
      const DATABASE_URL = await createLogins(master);
      const attacker = await connectAs(current, 'current');
      const { exitCode, logs } = await run(['block-app-login', current], { DATABASE_URL });
      expect(logs).toEqual([
        { level: 'warn', message: 'app_login_blocked_by_operator', category: 'security', user: current, endedSessions: 1 },
      ]);
      expect(exitCode).toBe(0);
      await expect(attacker.query('select 1')).rejects.toThrow();
      expect(await canLogIn(current)).toEqual([{ rolcanlogin: false }]);
      expect(await canConnect(current, 'current')).toBe(false);
      expect(await canConnect(leaked, 'leaked')).toBe(true);
      await ensureAppLogin(await ownerDatabase(), { user: current, password: 'current' });
      expect(await canConnect(current, 'current')).toBe(true);
    });

    const holdPasswordChange = async (client: pg.Client) => {
      await client.query('begin');
      await client.query(`alter role ${leaked} password 'taken'`);
    };

    describe.each(owners)('샌 계정이 비밀번호 변경을 커밋하지 않고 쥐고 있어도 된다: $owner', ({ master }) => {
      it.each([
        ['block-app-login', [{ rolcanlogin: false }]],
        ['drop-app-login', []],
      ])('%s', async (name, login) => {
        const DATABASE_URL = await createLogins(master);
        const attacker = await connectAs(leaked, 'leaked');
        await holdPasswordChange(attacker);
        expect(await run([name, leaked], { DATABASE_URL })).toMatchObject({ exitCode: 0, logs: [{ endedSessions: 1 }] });
        await expect(attacker.query('select 1')).rejects.toThrow();
        expect(await canLogIn(leaked)).toEqual(login);
      });
    });

    const untilNologinWaits = async () => {
      const db = await ownerDatabase();
      const waiting = sql`select pid from pg_stat_activity where wait_event_type = 'Lock' and query like '%nologin%'`;
      for (let checks = 0; checks < 100; checks += 1) {
        if ((await waiting.execute(db)).rows.length > 0) return;
        await Bun.sleep(50);
      }
      throw new Error('로그인 막기가 잠금을 기다리지 않는다');
    };

    it('막기가 밀리면 다시 시도하고, 그 사이 새로 붙은 세션도 끊는다', async () => {
      await createLogins(false);
      const url = new URL(pgTestUrl);
      const notOurs = await connectAs(decodeURIComponent(url.username), decodeURIComponent(url.password));
      await holdPasswordChange(notOurs);
      const blocked = run(['block-app-login', leaked]);
      try {
        await untilNologinWaits();
        const newcomer = await connectAs(leaked, 'leaked');
        await expect(Promise.race([holdPasswordChange(newcomer), Bun.sleep(10_000)])).rejects.toThrow();
      } finally {
        await notOurs.query('commit');
        await notOurs.end();
      }
      expect(await blocked).toMatchObject({ exitCode: 0 });
      expect(await canLogIn(leaked)).toEqual([{ rolcanlogin: false }]);
    }, 20_000);

    async function connectLeaked() {
      await createLogins(false);
      const attacker = await connectAs(leaked, 'leaked');
      const { rows } = await attacker.query<{ pid: number }>('select pg_backend_pid() as pid');
      return async (command: string) => {
        const program = `cat > /dev/null; ${command.replace('<pid>', String(rows[0]?.pid))}`;
        await sql`copy (select 1) to program ${sql.lit(program)}`.execute(await ownerDatabase());
      };
    }

    it('늦게 끝나는 세션은 기다렸다가 지운다', async () => {
      const onServer = await connectLeaked();
      await onServer('kill -STOP <pid>');
      await onServer('(sleep 2; kill -CONT <pid>) > /dev/null 2>&1 &');
      expect(await run(['drop-app-login', leaked])).toMatchObject({ exitCode: 0 });
      expect(await canLogIn(leaked)).toEqual([]);
    }, 20_000);

    it('끝나지 않는 세션이 있으면 계정을 지우지 않고 실패한다', async () => {
      const onServer = await connectLeaked();
      await onServer('kill -STOP <pid>');
      try {
        expect(await run(['drop-app-login', leaked])).toMatchObject({
          exitCode: 1,
          logs: [
            { message: 'owner_command_failed', field_message: `${leaked}의 세션 1개가 남아 있다. 같은 명령을 다시 실행한다` },
          ],
        });
        expect(await canLogIn(leaked)).toEqual([{ rolcanlogin: false }]);
      } finally {
        await onServer('kill -CONT <pid>');
      }
    }, 20_000);

    it('없는 계정이면 실패한다', async () => {
      expect(await run(['drop-app-login', leaked])).toMatchObject({
        exitCode: 1,
        logs: [{ message: 'owner_command_failed', field_message: `role "${leaked}" does not exist` }],
      });
    });
  });

  it.each([
    [[]],
    [['audit-events']],
    [['audit-events', 'not-a-uuid']],
    [['audit-events', USER, OTHER]],
    [['drop-app-login']],
    [['drop-app-login', 'tooday_app']],
    [['drop-app-login', 'tooday_app_test']],
    [['drop-app-login', leaked, current]],
    [['block-app-login', 'tooday_app']],
    [['block-app-login', new URL(pgTestUrl).username]],
    [['select 1']],
  ])('정해 둔 명령이 아니면 DB에 붙지 않고 1로 끝난다: %j', async (args) => {
    const { exitCode, logs } = await run(args, { DATABASE_URL: 'postgres://x:x@127.0.0.1:1/x' });
    expect(exitCode).toBe(1);
    expect(logs).toEqual([
      {
        level: 'error',
        message: 'owner_command_usage',
        usage:
          'audit-events <USER_ID> | block-app-login <tooday_app_1|tooday_app_2> | drop-app-login <tooday_app_1|tooday_app_2>',
      },
    ]);
  });
});
