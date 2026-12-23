import { afterAll, beforeAll, expect, it } from 'bun:test';
import { sql } from 'kysely';
import { SqlProjectStore, SqlTaskStore, SqlTaskSyncReader } from '#bff/modules/task/adapters/sql';
import { createPostgresDatabase } from '#bff/platform/db/postgres';
import { ownerDatabase, pgAppTestUrl, testDatabase } from '#bff/platform/db/testing';
import { silentLogger } from '#bff/platform/testing';

const TAG = process.env.TAG ?? '?';
const timeouts = { statementTimeoutMs: 10_000, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 5_000, queryResponseTimeoutMs: 30_000 };
const open = (poolSize = 10, t = timeouts) => createPostgresDatabase({ url: pgAppTestUrl, poolSize, timeouts: t, logger: silentLogger });
const input = (userId: string) => ({ userId, id: crypto.randomUUID(), title: 't', projectId: null, date: '2026-12-23', startAt: '09:00', durationMin: 30 });
const say = (name: string, data: unknown) => console.log(`RESULT ${TAG} ${name} ${JSON.stringify(data)}`);
async function user() {
  const owner = await ownerDatabase();
  const id = crypto.randomUUID();
  await sql`insert into users (id, email, name, password_hash) values (${id}, ${`${id}@example.com`}, 'x', 'x')`.execute(owner);
  return id;
}
const tally = (xs: string[]) => Object.fromEntries([...new Set(xs)].map((x) => [x, xs.filter((y) => y === x).length]));
const msg = (e: unknown) => (e instanceof Error ? e.message.slice(0, 60) : String(e));
beforeAll(async () => {
  await testDatabase();
  const owner = await ownerDatabase();
  // 제목이 slow:초 인 업무만 느리게 쓴다
  await sql`create or replace function tmp_slow() returns trigger language plpgsql as $$ begin
    if new.title like 'slow:%' then perform pg_sleep(substr(new.title, 6)::float); end if; return new; end $$`.execute(owner);
  await sql`create or replace trigger tmp_slow before insert on tasks for each row execute function tmp_slow()`.execute(owner);
});
afterAll(async () => {
  await sql`drop function tmp_slow() cascade`.execute(await ownerDatabase());
});

async function slowBurst(count: number, seconds: number, pods = 1) {
  const u = await user();
  const dbs = Array.from({ length: pods }, () => open());
  const stores = dbs.map((db) => new SqlTaskStore(db));
  const t0 = performance.now();
  const r = await Promise.all(Array.from({ length: count * pods }, (_, i) => (stores[i % pods] as SqlTaskStore).create({ ...input(u), title: `slow:${seconds}` }).then(() => ({ r: 'ok', ms: performance.now() - t0 }), (e) => ({ r: msg(e), ms: performance.now() - t0 }))));
  say(`slow-burst n=${count} each=${seconds}s pods=${pods}`, { ...tally(r.map((x) => x.r)), lastOkMs: Math.round(Math.max(0, ...r.filter((x) => x.r === 'ok').map((x) => x.ms))) });
  await Promise.all(dbs.map((db) => db.destroy()));
}
if (process.env.PART === 'slow') {
  // 저마다 다른 사용자·풀이라 함께 돌려도 서로 기다리지 않는다
  if (process.env.SLOW) it('slow', () => Promise.all([slowBurst(20, 1.2), slowBurst(30, 0.6), slowBurst(60, 0.3), slowBurst(10, 1.2), slowBurst(10, 1.2, 2), slowBurst(5, 1.2, 2)]), 90_000);

  it('sum', async () => {
    // 줄에서 9초, 풀에서 4.5초, 다른 Pod의 잠금에서 9초, 문장 하나에 8초
    const u = await user();
    const db = open(3);
    const other = open(2);
    const store = new SqlTaskStore(db);
    const t0 = performance.now();
    const at = () => Math.round(performance.now() - t0);
    const hold = (s: number) => other.transaction().execute(async (trx) => {
      await sql`select pg_advisory_xact_lock(hashtext(${u}))`.execute(trx);
      for (const _ of [1, 2]) await sql`select pg_sleep(${s / 2}::float)`.execute(trx);
    });
    const h1 = hold(9);
    await Bun.sleep(200);
    const first = store.create(input(u)).then(() => `ok:${at()}`, (e) => `${msg(e)}:${at()}`);
    await Bun.sleep(100);
    const start = at();
    const second = store.create({ ...input(u), title: 'slow:8' }).then(() => `ok:${at() - start}`, (e) => `${msg(e)}:${at() - start}`);
    await Bun.sleep(8500);
    const h2 = hold(13.4);
    const busy = Array.from({ length: 3 }, () => sql`select pg_sleep(4.7)`.execute(db).then(() => 0, () => 1));
    say('sum of waits(ms from request)', { first: await first, second: await second });
    await Promise.allSettled([h1, h2, ...busy]);
    const { rows } = await sql`select title from tasks where user_id = ${u}`.execute(await ownerDatabase());
    say('sum rows', rows);
    await Promise.all([db.destroy(), other.destroy()]);
  }, 80_000);
}
if (process.env.PART === 'order') {
  it('order', async () => {
    const u = await user();
    const pods = Array.from({ length: 3 }, () => open());
    const reader = open(2);
    const sync = new SqlTaskSyncReader(reader);
    const ids = new Set<string>();
    let done = false;
    const seen = new Set<string>();
    let polls = 0;
    const poll = (async () => {
      let cursor = 0;
      for (let last = false; ; ) {
        last = done;
        const page = await sync.changes({ userId: u, cursor, limit: polls % 2 ? 7 : undefined });
        polls += 1;
        for (const c of [...page.tasks, ...page.projects]) seen.add(`${c.id}@${c.syncSeq}`);
        cursor = page.cursor;
        if (last && !page.hasMore) break;
      }
    })();
    let failed = 0;
    await Promise.all(pods.flatMap((db) => {
      const tasks = new SqlTaskStore(db);
      const projects = new SqlProjectStore(db);
      return Array.from({ length: 150 }, async (_, i) => {
        await Bun.sleep(Math.random() * 400);
        const id = crypto.randomUUID();
        try {
          if (i % 5 === 0) await projects.create({ userId: u, id, name: 'p', color: 'blue' });
          else await tasks.create({ ...input(u), id });
          ids.add(id);
        } catch { failed += 1; }
      });
    }));
    done = true;
    await poll;
    const seenIds = new Set([...seen].map((x) => x.split('@')[0]));
    const { rows } = await sql<{ n: number; d: number }>`select count(*)::int n, count(distinct sync_seq)::int d from (select sync_seq from tasks where user_id=${u} union all select sync_seq from projects where user_id=${u}) x`.execute(await ownerDatabase());
    say('order 3 pods x150', { written: ids.size, failed, polls, missed: [...ids].filter((id) => !seenIds.has(id)).length, rows: rows[0] });
    await Promise.all([...pods, reader].map((db) => db.destroy()));
  }, 60_000);

  it('destroyed', async () => {
    const u = await user();
    const db = open();
    const store = new SqlTaskStore(db);
    const owner = await ownerDatabase();
    let writes: Promise<PromiseSettledResult<unknown>[]> | undefined;
    let closing: Promise<void> | undefined;
    await owner.transaction().execute(async (trx) => {
      await sql`select pg_advisory_xact_lock(hashtext(${u}))`.execute(trx);
      writes = Promise.allSettled(Array.from({ length: 12 }, () => store.create(input(u))));
      await Bun.sleep(300);
      closing = db.destroy();
      await Bun.sleep(100);
    });
    const r = await (writes as Promise<PromiseSettledResult<unknown>[]>);
    await closing;
    say('destroy while queued', { ...tally(r.map((x) => (x.status === 'fulfilled' ? 'ok' : msg(x.reason)))), users: (db as { userWriteTurns?: { userCount: number } }).userWriteTurns?.userCount });
  }, 30_000);

  it('ticks', async () => {
    // 닫힌 DB의 쓰기가 시작한 자리에서 몇 틱 뒤 실패하는지(1 이상이면 제품 경로에서는 줄이 겹치지 않는다)
    const db = open();
    await db.destroy();
    let ticks = 0;
    let settled = false;
    let threw = false;
    try {
      void db.transaction().execute(async () => {}).then(() => { settled = true; }, () => { settled = true; });
    } catch { threw = true; }
    while (!settled && ticks < 1000) { await null; ticks += 1; }
    say('destroyed write', { threwSynchronously: threw, microticks: ticks });
  });
}
if (process.env.PART === 'http') {
  it('http', async () => {
    const { testApp, memoryStores } = await import('#bff/testing');
    const { testConfig } = await import('#bff/platform/config/testing');
    const { SqlUserStore } = await import('#bff/modules/auth/adapters/sql');
    const config = testConfig();
    const db = open(4, { ...timeouts, statementTimeoutMs: 300 });
    const lines: string[] = [];
    const log = (level: string) => (event: string, fields?: object) => { lines.push(`${level} ${event} ${JSON.stringify(fields ?? {})}`); };
    const logger = { info: log('info'), warn: log('warn'), error: log('error'), debug: log('debug'), child: () => logger } as never;
    const stores = memoryStores(config);
    const app = testApp({ config, ...stores, users: new SqlUserStore(db), userReader: stores.userReader, tasks: new SqlTaskStore(db), projects: new SqlProjectStore(db), logger });
    const headers = { 'Content-Type': 'application/json', Origin: 'http://localhost:3000', 'X-Client': 'native' };
    const res = await app.request('/trpc/auth.signup', { method: 'POST', headers, body: JSON.stringify({ email: `${crypto.randomUUID()}@tooday.app`, password: 'tooday-pass-123', name: 't' }) });
    const body = (await res.json()) as { result: { data: { accessToken: string; user: { id: string } } } };
    const auth = { ...headers, Authorization: `Bearer ${body.result?.data?.accessToken}` };
    const u = body.result.data.user.id;
    const create = () => app.request('/trpc/task.create', { method: 'POST', headers: auth, body: JSON.stringify({ id: crypto.randomUUID(), title: 't', projectId: null, date: '2026-12-23', startAt: '09:00', durationMin: 30 }) });
    const owner = await ownerDatabase();
    const answers = await owner.transaction().execute(async (trx) => {
      await sql`select pg_advisory_xact_lock(hashtext(${u}))`.execute(trx);
      return Promise.all(Array.from({ length: 4 }, async () => { const r = await create(); return { status: r.status, retryAfter: r.headers.get('retry-after'), body: (await r.text()).slice(0, 260) }; }));
    });
    say('http', { signup: res.status, answers });
    say('http logs', lines.filter((l) => !l.includes('signup')).map((l) => l.slice(0, 200)));
    await db.destroy();
  }, 30_000);
}

if (process.env.PART === 'quota') {
  for (let round = 0; round < 5; round += 1)
    it(`Pod 둘이 함께 만들어도 쿼터를 넘지 않는다 ${round}`, async () => {
      const u = await user();
      const pods = [open(4), open(4)];
      const r = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => new SqlTaskStore(pods[i % 2] as never, 3).create(input(u))));
      await Promise.all(pods.map((db) => db.destroy()));
      expect(r.filter((x) => x.status === 'fulfilled').length).toBe(3);
    });
}
