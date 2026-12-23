import { describe, expect, it } from 'bun:test';
import { type Kysely, sql } from 'kysely';
import { JOB_LOCK_NAMESPACE } from '#bff/platform/db/job-lock';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { ownerDatabase, pgAppTestUrl, storedAuditEvents, testDatabase } from '#bff/platform/db/testing';
import { LOG_FORMAT_INVALID } from '#bff/platform/log-format';
import { NODE_ENV_INVALID } from '#bff/platform/node-env';
import { redisTestUrl } from '#bff/platform/redis/testing';

const START_INDEX = [process.execPath, '--no-env-file', 'src/index.ts'];

async function runIndex(env: Record<string, string>) {
  const child = Bun.spawn(START_INDEX, {
    cwd: `${import.meta.dir}/..`,
    env,
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 30_000,
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  const records = `${stdout}${stderr}`
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  return { exitCode, records };
}

async function runIndexUntilLogged(message: string, env: Record<string, string>) {
  const child = Bun.spawn(START_INDEX, {
    cwd: `${import.meta.dir}/..`,
    env: { NODE_ENV: 'test', BFF_LOG_FORMAT: 'json', BFF_PORT: '0', ...env },
    stdout: 'pipe',
    stderr: 'inherit',
    timeout: 30_000,
  });
  let output = '';
  for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
    output += chunk;
    if (output.includes(`"message":"${message}"`)) child.kill('SIGKILL');
  }
  await child.exited;
  return output;
}

async function countedByRetentionAlarm() {
  const alarms = await Bun.file(`${import.meta.dir}/../../../deploy/terraform/alarms.tf`).text();
  const [, field, value] = /"audit_retention_finished" \{[^}]*pattern\s+= "\{ \$\.(\w+) = \\"(\w+)\\" \}"/.exec(alarms) ?? [];
  if (!field || !value) throw new Error('alarms.tf에서 audit_retention_finished가 세는 줄의 필드와 값을 읽지 못했다');
  return { field, value };
}

async function tablesWaitedFor(db: Kysely<DatabaseSchema>): Promise<string[]> {
  const { rows } = await sql<{ name: string }>`
    select relation::regclass::text as name from pg_locks
    where locktype = 'relation' and not granted
      and database = (select oid from pg_database where datname = current_database())
    order by name
  `.execute(db);
  return rows.map(({ name }) => name);
}

async function heldJobLocks(db: Kysely<DatabaseSchema>): Promise<string[]> {
  const { rows } = await sql<{ name: string }>`
    select name from unnest(array['audit-retention', 'refresh-token-sweep', 'tombstone-sweep']) as name
    join pg_locks on objid = hashtext(name)::oid
    where locktype = 'advisory' and granted and classid = ${JOB_LOCK_NAMESPACE}
      and database = (select oid from pg_database where datname = current_database())
    order by name
  `.execute(db);
  return rows.map(({ name }) => name);
}

describe('BFF 진입점 — 기동 중 DB에 닿지 않을 때', () => {
  it('process_fatal_error 한 줄(JSON)만 남기고 1로 끝난다', async () => {
    const { exitCode, records } = await runIndex({
      NODE_ENV: 'test',
      BFF_LOG_FORMAT: 'json',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:1/tooday',
    });

    expect(exitCode).toBe(1);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      level: 'error',
      message: 'process_fatal_error',
      field_message: 'connect ECONNREFUSED 127.0.0.1:1',
    });
  }, 60_000);
});

describe('BFF 진입점 — 설정 오류', () => {
  it('프로덕션에서 DATABASE_URL이 없으면 process_fatal_error 한 줄(프로덕션 기본 JSON)만 남기고 1로 끝난다', async () => {
    const { exitCode, records } = await runIndex({ NODE_ENV: 'production' });

    expect(exitCode).toBe(1);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      level: 'error',
      message: 'process_fatal_error',
      field_message: 'DATABASE_URL은 프로덕션에서 필수다 (미설정 시 개발용 로컬 DB로 붙는 것을 막는다).',
    });
  }, 60_000);

  it('런타임 설정이 잘못되면 process_fatal_error 한 줄만 남기고 1로 끝난다', async () => {
    const { exitCode, records } = await runIndex({
      NODE_ENV: 'test',
      BFF_LOG_FORMAT: 'json',
      BFF_IDLE_TIMEOUT_SECONDS: '999',
    });

    expect(exitCode).toBe(1);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      level: 'error',
      message: 'process_fatal_error',
      field_message: 'BFF_IDLE_TIMEOUT_SECONDS는 255 이하여야 한다(Bun 제약).',
    });
  }, 60_000);
});

describe('BFF 진입점 — 규칙 밖 NODE_ENV (T202)', () => {
  it('BFF_LOG_FORMAT 없이도 process_fatal_error 한 줄(JSON)만 남기고 1로 끝난다', async () => {
    const { exitCode, records } = await runIndex({ NODE_ENV: 'production\n' });

    expect(exitCode).toBe(1);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ level: 'error', message: 'process_fatal_error', field_message: NODE_ENV_INVALID });
  }, 60_000);
});

describe('BFF 진입점 — 규칙 밖 BFF_LOG_FORMAT (T205)', () => {
  it('process_fatal_error 한 줄(JSON)만 남기고 1로 끝난다', async () => {
    const { exitCode, records } = await runIndex({ NODE_ENV: 'test', BFF_LOG_FORMAT: 'JSON' });

    expect(exitCode).toBe(1);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ level: 'error', message: 'process_fatal_error', field_message: LOG_FORMAT_INVALID });
  }, 60_000);
});

describe.skipIf(!redisTestUrl)('BFF 진입점 — 기동할 때 Redis (T263)', () => {
  it('Redis가 인증을 거절하면 포트를 열기 전에 이유를 남기고 1로 끝난다', async () => {
    await testDatabase();
    const url = new URL(redisTestUrl ?? '');
    url.username = 'nobody';
    url.password = 'wrong';
    const portHolder = Bun.serve({ port: 0, fetch: () => new Response() });

    const { exitCode, records } = await runIndex({
      NODE_ENV: 'test',
      BFF_LOG_FORMAT: 'json',
      BFF_PORT: String(portHolder.port),
      BFF_MIGRATE_ON_BOOT: 'false',
      DATABASE_URL: pgAppTestUrl,
      REDIS_URL: url.href,
    }).finally(() => portHolder.stop(true));

    expect(exitCode).toBe(1);
    expect(records.map(({ message }) => message)).toEqual(['database_ready', 'process_fatal_error']);
    expect(records.at(-1).field_message).toStartWith('Redis가 REDIS_URL의 계정이나 비밀번호를 거절했다: WRONGPASS ');
  }, 60_000);

  it('Redis에 붙지 못하면 이유를 남기고 서버를 켠다', async () => {
    await testDatabase();
    const output = await runIndexUntilLogged('server_started', {
      BFF_MIGRATE_ON_BOOT: 'false',
      DATABASE_URL: pgAppTestUrl,
      REDIS_URL: 'redis://:token@127.0.0.1:1',
    });
    expect(output).toContain('"message":"redis_credentials_unverified"');
    expect(output).toContain('"message":"server_started"');
  }, 60_000);
});

describe('BFF 진입점 — 주기 작업', () => {
  it('앱의 로그인 계정으로 켜면 1년이 지난 감사 기록을 지운다', async () => {
    await testDatabase();
    await sql`
      insert into audit_events (id, event, user_id, occurred_at)
      values (gen_random_uuid(), 'auth_signup', gen_random_uuid(), now() - interval '2 years')
    `.execute(await ownerDatabase());

    const output = await runIndexUntilLogged('audit_events_pruned', {
      BFF_MIGRATE_ON_BOOT: 'false',
      DATABASE_URL: pgAppTestUrl,
    });

    expect(output).toContain('"message":"audit_events_pruned"');
    expect(await storedAuditEvents()).toEqual([]);
  }, 60_000);

  it('지울 감사 기록이 없어도, 끝나면 Terraform의 경보가 세는 줄을 남긴다', async () => {
    await testDatabase();
    const { field, value } = await countedByRetentionAlarm();

    const output = await runIndexUntilLogged(value, { BFF_MIGRATE_ON_BOOT: 'false', DATABASE_URL: pgAppTestUrl });

    const records = output
      .split('\n')
      .slice(0, -1)
      .map((line) => JSON.parse(line));
    expect(records.filter((record) => record[field] === value)).toEqual([expect.objectContaining({ deleted: 0 })]);
  }, 60_000);

  it('세 정리는 저마다 자기 이름의 잠금을 쥔 채 지운다 (T282)', async () => {
    await testDatabase();
    const owner = await ownerDatabase();
    await owner.transaction().execute(async (blocker) => {
      await sql`lock table refresh_tokens, tasks, audit_events in exclusive mode`.execute(blocker);
      const child = Bun.spawn(START_INDEX, {
        cwd: `${import.meta.dir}/..`,
        env: { NODE_ENV: 'test', BFF_PORT: '0', BFF_MIGRATE_ON_BOOT: 'false', DATABASE_URL: pgAppTestUrl },
        stdout: 'ignore',
        stderr: 'inherit',
      });
      try {
        const deadline = Date.now() + 20_000;
        let tables = await tablesWaitedFor(blocker);
        while (tables.length < 3 && Date.now() < deadline) {
          await Bun.sleep(20);
          tables = await tablesWaitedFor(blocker);
        }
        expect(tables).toEqual(['audit_events', 'refresh_tokens', 'tasks']);
        expect(await heldJobLocks(blocker)).toEqual(['audit-retention', 'refresh-token-sweep', 'tombstone-sweep']);
      } finally {
        child.kill('SIGKILL');
        await child.exited;
      }
    });
  }, 60_000);
});
