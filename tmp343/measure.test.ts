import { expect, it } from 'bun:test';
import { sql } from 'kysely';
import pg from 'pg';
import { createPostgresReadinessDatabase } from '#bff/platform/db/postgres';
import { ownerDatabase, pgTestUrl, testDatabase } from '#bff/platform/db/testing';
import { createReadiness } from '#bff/platform/readiness';
import { startFreezableProxy } from '#bff/platform/redis/testing';

function open(url: string) {
  const started = performance.now();
  const lines: { at: number; message: string; text: string }[] = [];
  const record = (level: string) => (message: string, fields?: unknown) =>
    void lines.push({ at: Math.round(performance.now() - started), message, text: `${level} ${message} ${JSON.stringify(fields)}` });
  const logger = { info: record('info'), warn: record('warn'), error: record('error') };
  const db = createPostgresReadinessDatabase({ url, answerWithinMs: 2000, logger });
  const readiness = createReadiness([{ name: 'database', required: true, run: async () => void (await sql`select 1`.execute(db)) }], { logger });
  return { lines, db, readiness, own: () => lines.filter(({ message }) => message.startsWith('readiness')) };
}
const at = (edit: (url: URL) => void) => { const url = new URL(pgTestUrl); edit(url); return url.toString(); };
const word = crypto.randomUUID();

async function probe(name: string, url: string, times = 4) {
  const { lines, db, readiness, own } = open(url);
  const reports = [];
  for (let i = 0; i < times; i += 1) reports.push(await readiness.check());
  reports.push(...(await Promise.all([readiness.check(), readiness.check(), readiness.check()])));
  await db.destroy().catch(() => {});
  console.log(`## ${name}: 점검 ${reports.length}번, 준비 안 됨 ${reports.filter((r) => !r.ready).length}번, 줄 ${own().length}`);
  for (const line of lines) console.log(`##   ${line.at}ms ${line.text}`);
}

it('문구', async () => {
  await testDatabase();
  const owner = await ownerDatabase();
  await probe('거절', at((u) => { u.port = '1'; }));
  await probe('없는 이름', at((u) => { u.hostname = 'nohost.invalid'; }));
  await sql`create role lim login password ${sql.lit(word)} connection limit 0`.execute(owner);
  const lim = (secret: string) => at((u) => { u.username = 'lim'; u.password = secret; });
  await probe('틀린 비밀번호', lim('nope'));
  await probe('계정 한도', lim(word));
  await sql`alter role lim connection limit -1`.execute(owner);
  const { rows } = await sql<{ m: string; r: string }>`select current_setting('max_connections') m, current_setting('superuser_reserved_connections') r`.execute(owner);
  const holders: pg.Client[] = [];
  for (let i = 0; i < Number(rows[0]?.m) - Number(rows[0]?.r); i += 1) {
    const client = new pg.Client({ connectionString: pgTestUrl });
    client.on('error', () => {});
    try { await client.connect(); holders.push(client); } catch { break; }
  }
  await probe('서버 자리 없음(소유자 몫만 남음)', lim(word));
  for (;;) {
    const client = new pg.Client({ connectionString: pgTestUrl });
    client.on('error', () => {});
    try { await client.connect(); holders.push(client); } catch { break; }
  }
  await probe('서버 자리 없음(모두 참)', lim(word));
  await Promise.all(holders.map((client) => client.end()));
  await sql`drop role lim`.execute(owner);
  const mute = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
  await probe('붙지만 답 없음', at((u) => { u.hostname = '127.0.0.1'; u.port = String(mute.port); }), 2);
  mute.stop(true);
}, 60_000);

it('겹친 점검과 멈춤', async () => {
  for (const every of [20, 100, 700]) {
    const proxy = startFreezableProxy(pgTestUrl);
    const { db, readiness, lines, own } = open(proxy.url);
    const answers: { from: number; to: number; ok: boolean }[] = [];
    const t0 = performance.now();
    const pending: Promise<void>[] = [];
    let frozen = false;
    const freezer = setInterval(() => { if (frozen) proxy.freezeExisting(); }, 1);
    while (performance.now() - t0 < 9_000) {
      const from = performance.now() - t0;
      frozen = from > 1_000 && from < 6_000;
      pending.push(readiness.check().then(({ ready }) => void answers.push({ from, to: performance.now() - t0, ok: ready })));
      await Bun.sleep(every);
    }
    await Promise.all(pending);
    clearInterval(freezer);
    const flips = answers.filter((a, i) => i > 0 && a.ok !== answers[i - 1]?.ok).length;
    const late = answers.filter((a, i) => !a.ok && answers.slice(0, i).some((b) => b.ok && b.from > a.from)).length;
    console.log(`## 멈춤 5초, ${every}ms마다: 점검 ${answers.length}, 실패 ${answers.filter((a) => !a.ok).length}, 답이 바뀐 때 ${flips}, 나중 점검이 된 뒤에 실패로 끝난 앞 점검 ${late}, 줄 ${own().length}`);
    for (const line of lines) console.log(`##   ${line.at}ms ${line.text}`);
    expect(own().at(-1)?.message).toBe('readiness_check_recovered');
    await db.destroy().catch(() => {});
    proxy.stop();
  }
}, 60_000);

it('한꺼번에 많이', async () => {
  for (const count of [1_000, 10_000, 40_000]) {
    const { db, readiness, own } = open(pgTestUrl);
    await readiness.check();
    const t0 = performance.now();
    const reports = await Promise.all(Array.from({ length: count }, () => readiness.check()));
    console.log(`## 한꺼번에 ${count}: ${Math.round(performance.now() - t0)}ms, 실패 ${reports.filter((r) => !r.ready).length}, 줄 ${own().length}`);
    for (const line of own().slice(0, 6)) console.log(`##   ${line.at}ms ${line.text}`);
    await db.destroy().catch(() => {});
  }
}, 60_000);
