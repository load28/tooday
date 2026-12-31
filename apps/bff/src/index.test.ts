import { describe, expect, it } from 'bun:test';
import { type Kysely, sql } from 'kysely';
import { JOB_LOCK_NAMESPACE } from '#bff/platform/db/job-lock';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { ownerDatabase, pgAppTestUrl, storedAuditEvents, testDatabase } from '#bff/platform/db/testing';
import { LOG_FORMAT_INVALID } from '#bff/platform/log-format';
import { NODE_ENV_INVALID } from '#bff/platform/node-env';
import { redisTestUrl, startFreezableProxy, waitFor } from '#bff/platform/redis/testing';

const START_INDEX = [process.execPath, '--no-env-file', 'src/index.ts'];
const POSTGRES_TERMINATE = '5800000004';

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

async function countedByReadyAlarm(): Promise<(line: Record<string, unknown>) => boolean> {
  const alarms = await Bun.file(`${import.meta.dir}/../../../deploy/terraform/alarms.tf`).text();
  const [, pattern] = /"bff_ready" \{[^}]*pattern\s+= "\{ (.+) \}"/.exec(alarms) ?? [];
  if (!pattern) throw new Error('alarms.tf에서 bff_ready가 세는 줄의 조건을 찾지 못했다');
  const conditions = pattern.split(' && ').map((condition) => {
    const [, field, value] = /^\(\$\.(\w+) = (.+)\)$/.exec(condition) ?? [];
    if (!field || !value) throw new Error(`alarms.tf의 bff_ready 조건을 읽지 못했다: ${condition}`);
    return { field, value: JSON.parse(value.replaceAll('\\"', '"')) };
  });
  return (line) => conditions.every(({ field, value }) => line[field] === value);
}

async function tablesWaitedForByJobs(db: Kysely<DatabaseSchema>): Promise<Record<string, string>> {
  const { rows } = await sql<{ job: string; relation: string }>`
    select job, waiting.relation::regclass::text as relation
    from unnest(array['audit-retention', 'refresh-token-sweep', 'tombstone-sweep']) as job
    join pg_locks held on held.locktype = 'advisory' and held.granted
      and held.classid = ${JOB_LOCK_NAMESPACE} and held.objid = hashtext(job)::oid
    join pg_locks waiting on waiting.pid = held.pid and waiting.locktype = 'relation' and not waiting.granted
    where held.database = (select oid from pg_database where datname = current_database())
  `.execute(db);
  return Object.fromEntries(rows.map(({ job, relation }) => [job, relation]));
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
      field_message: 'BFF_IDLE_TIMEOUT_SECONDS는 255 이하여야 한다 (Bun 제약).',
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

  it('세 정리는 저마다 자기 이름의 잠금을 쥔 그 연결로 지운다 (T282, T288)', async () => {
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
        let waiting = await tablesWaitedForByJobs(blocker);
        while (Object.keys(waiting).length < 3 && Date.now() < deadline) {
          await Bun.sleep(20);
          waiting = await tablesWaitedForByJobs(blocker);
        }
        expect(waiting).toEqual({
          'audit-retention': 'audit_events',
          'refresh-token-sweep': 'refresh_tokens',
          'tombstone-sweep': 'tasks',
        });
      } finally {
        child.kill('SIGKILL');
        await child.exited;
      }
    });
  }, 60_000);
});

async function startServer(env: Record<string, string>) {
  const child = Bun.spawn(START_INDEX, {
    cwd: `${import.meta.dir}/..`,
    env: {
      NODE_ENV: 'test',
      BFF_LOG_FORMAT: 'json',
      BFF_PORT: '0',
      BFF_MIGRATE_ON_BOOT: 'false',
      DATABASE_URL: pgAppTestUrl,
      ...env,
    },
    stdout: 'pipe',
    stderr: 'inherit',
  });
  const started = Promise.withResolvers<number>();
  let output = '';
  const readOutput = async () => {
    for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
      output += chunk;
      const [, port] = /"message":"server_started".*"port":(\d+)/.exec(output) ?? [];
      if (port) started.resolve(Number(port));
    }
    started.reject(new Error(`서버가 켜지기 전에 끝났다: ${output}`));
  };
  void readOutput();
  const port = await started.promise;
  return {
    logs: (message: string) =>
      output
        .split('\n')
        .slice(0, -1)
        .filter((line) => line.includes(`"message":"${message}"`))
        .map((line) => JSON.parse(line)),
    async ready() {
      const response = await fetch(`http://127.0.0.1:${port}/ready`);
      return { status: response.status, checks: (await response.json()).checks };
    },
    async health() {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      return response.status;
    },
    async stop(signal: 'SIGTERM' | 'SIGKILL') {
      child.kill(signal);
      await child.exited;
    },
  };
}

describe('BFF 진입점 — 준비 점검 (T335)', () => {
  const READY = { status: 200, checks: { database: 'ok' } };
  const NOT_READY = { status: 503, checks: { database: 'fail' } };

  it('요청 풀의 연결을 모두 쓰고 있어도 DB가 답하면 준비됨이다', async () => {
    await testDatabase();
    const owner = await ownerDatabase();
    await owner.transaction().execute(async (blocker) => {
      await sql`lock table refresh_tokens, tasks, audit_events in exclusive mode`.execute(blocker);
      const bff = await startServer({ BFF_PG_POOL_SIZE: '1' });
      try {
        const deadline = Date.now() + 5_000;
        while (Object.keys(await tablesWaitedForByJobs(blocker)).length === 0 && Date.now() < deadline) await Bun.sleep(20);
        expect(Object.keys(await tablesWaitedForByJobs(blocker))).toHaveLength(1);
        expect(await bff.ready()).toEqual(READY);
      } finally {
        await bff.stop('SIGKILL');
      }
    });
  }, 60_000);

  it('DB가 답하지 않으면 겹친 점검까지 준비 안 됨이고, 새로 붙을 수 있으면 다음 점검에 준비됨이며, 바뀔 때만 까닭을 남긴다 (T343)', async () => {
    await testDatabase();
    const proxy = startFreezableProxy(pgAppTestUrl);
    const bff = await startServer({ DATABASE_URL: proxy.url });
    try {
      expect(await bff.ready()).toEqual(READY);
      proxy.freezeExisting();
      expect(await Promise.all([bff.ready(), bff.ready(), bff.ready()])).toEqual([NOT_READY, NOT_READY, NOT_READY]);
      expect(await bff.ready()).toEqual(READY);
      proxy.stop();
      const refusals = () => bff.logs('readiness_check_failed').filter(({ code }) => code === 'ECONNREFUSED');
      const deadline = Date.now() + 5_000;
      while (refusals().length === 0 && Date.now() < deadline) expect(await bff.ready()).toEqual(NOT_READY);
      for (let again = 0; again < 3; again += 1) expect(await bff.ready()).toEqual(NOT_READY);

      expect(refusals()).toEqual([expect.objectContaining({ level: 'warn', check: 'database' })]);
      expect(bff.logs('readiness_check_recovered')).toEqual([expect.objectContaining({ level: 'info', check: 'database' })]);
    } finally {
      await bff.stop('SIGKILL');
    }
  }, 60_000);

  it('Terraform의 준비 경보는 200으로 답한 준비 점검만 센다 (T397)', async () => {
    await testDatabase();
    const isCounted = await countedByReadyAlarm();
    const proxy = startFreezableProxy(pgAppTestUrl);
    const bff = await startServer({ NODE_ENV: 'development', DATABASE_URL: proxy.url });
    const countedLines = () => bff.logs('request').filter(isCounted);
    try {
      expect(await bff.ready()).toEqual(READY);
      expect(await waitFor(() => bff.logs('request').length === 1)).toBe(true);
      expect(countedLines()).toHaveLength(1);
      proxy.freezeExisting();
      expect(await bff.ready()).toEqual(NOT_READY);
      expect(await bff.health()).toBe(200);
      expect(await waitFor(() => bff.logs('request').length === 3)).toBe(true);
      expect(countedLines()).toHaveLength(1);
    } finally {
      await bff.stop('SIGKILL');
      proxy.stop();
    }
  }, 60_000);

  it('종료할 때 요청 풀과 점검의 연결을 모두 서버에 알리고 닫는다', async () => {
    await testDatabase();
    const proxy = startFreezableProxy(pgAppTestUrl);
    const bff = await startServer({ DATABASE_URL: proxy.url });
    try {
      expect(await bff.ready()).toEqual(READY);
      await bff.stop('SIGTERM');
      await waitFor(() => proxy.openConnections() === 0);
      const farewells = proxy.lastBytesOfClosed();
      expect(farewells.length).toBeGreaterThanOrEqual(2);
      expect(new Set(farewells)).toEqual(new Set([POSTGRES_TERMINATE]));
    } finally {
      proxy.stop();
    }
  }, 60_000);
});
