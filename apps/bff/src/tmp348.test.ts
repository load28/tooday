import { it } from 'bun:test';
import { sql } from 'kysely';
import { ensureAppLogin } from '#bff/platform/db/app-login';
import { ownerDatabase, pgTestUrl, testDatabase } from '#bff/platform/db/testing';
import { startFreezableProxy } from '#bff/platform/redis/testing';

const label = process.env.LABEL ?? 'new';
const say = (t: string) => console.log(`## [${label}] ${t}`);
const ROLE = 'tooday_app_rev';
const PW = crypto.randomUUID();
const roleUrl = () => { const u = new URL(pgTestUrl); u.username = ROLE; u.password = PW; return u.toString(); };

async function boot(url: string, env: Record<string, string> = {}) {
  const child = Bun.spawn([process.execPath, '--no-env-file', 'src/index.ts'], { cwd: `${import.meta.dir}/..`, env: { NODE_ENV: 'test', BFF_LOG_FORMAT: 'json', BFF_PORT: '0', BFF_MIGRATE_ON_BOOT: 'false', BFF_SHUTDOWN_DRAIN_DELAY_MS: '0', DATABASE_URL: url, ...env }, stdout: 'pipe', stderr: 'inherit' });
  const logs: string[] = [];
  const up = Promise.withResolvers<number>();
  void (async () => { let b = ''; for await (const c of child.stdout.pipeThrough(new TextDecoderStream())) { b += c; const parts = b.split('\n'); b = parts.pop() ?? ''; for (const l of parts) { logs.push(l); const m = /"server_started".*"port":(\d+)/.exec(l); if (m) up.resolve(Number(m[1])); } } up.reject(new Error(logs.join('\n'))); })();
  const port = await up.promise;
  const ready = async () => { const s = performance.now(); const r = await fetch(`http://127.0.0.1:${port}/ready`, { signal: AbortSignal.timeout(8000) }).then((x) => x.status, (e) => e.name); return `${r}/${Math.round(performance.now() - s)}ms`; };
  const warns = () => { const n: Record<string, number> = {}; for (const l of logs) { try { const r = JSON.parse(l); if (r.level !== 'info') { const k = [r.message, r.code, r.timeoutMs].filter(Boolean).join(' '); n[k] = (n[k] ?? 0) + 1; } } catch {} } return JSON.stringify(n); };
  return { child, ready, warns, logs, port };
}
async function setup() {
  await testDatabase();
  const owner = await ownerDatabase();
  await ensureAppLogin(owner, { user: ROLE, password: PW } as never);
  const count = async () => Number((await sql<{ n: string }>`select count(*) as n from pg_stat_activity where usename = ${ROLE}`.execute(owner)).rows[0]!.n);
  const kill = () => sql`select pg_terminate_backend(pid) from pg_stat_activity where usename = ${ROLE}`.execute(owner);
  const raw = (q: string) => sql.raw(q).execute(owner);
  return { owner, count, kill, raw };
}
const series = async (f: () => Promise<string>, n: number, gap = 200) => { const out: string[] = []; for (let i = 0; i < n; i++) { out.push(await f()); await Bun.sleep(gap); } return out.join(' '); };

const login = async (port: number) => { const t = performance.now(); const r = await fetch(`http://127.0.0.1:${port}/trpc/auth.login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' }, body: JSON.stringify({ email: `${crypto.randomUUID()}@tooday.app`, password: 'correct-horse-battery' }), signal: AbortSignal.timeout(40_000) }).then((x) => x.status, () => 0); return { r, ms: Math.round(performance.now() - t) }; };
const RATE = { BFF_RATE_LIMIT_LOGIN_IP: '100000' };

if (process.env.SCENE === 'life') it('수명', async () => {
  const { count, raw } = await setup();
  const b = await boot(roleUrl(), RATE);
  await Promise.all(Array.from({ length: 6 }, () => login(b.port)));
  await b.ready();
  const open = await count();
  for (const [name, limit] of [['딱 찬 한도', open], ['하나 넘친 한도', open - 1]] as const) {
    await raw(`alter role ${ROLE} connection limit ${limit}`);
    const out: string[] = [];
    for (let i = 0; i < 16; i++) { const [a, l] = await Promise.all([b.ready(), login(b.port)]); out.push(`${a.split('/')[0]}|${l.r}`); await Bun.sleep(500); }
    say(`수명 ${process.env.LIFE} ${name} ${limit}(연결 ${open}): 점검|요청 ${out.join(' ')} 끝 연결 ${await count()}`);
  }
  say(`경고 ${b.warns()}`);
  b.child.kill('SIGKILL'); await b.child.exited;
}, 60_000);

for (const wait of process.env.SCENE === 'blocked' ? [0, 20] : []) it(`막힘 ${wait}`, async () => {
  await setup();
  const proxy = startFreezableProxy(roleUrl());
  const b = await boot(proxy.url, { ...RATE, BFF_PG_POOL_SIZE: '3' });
  for (let i = 0; i < 3; i++) await Promise.all(Array.from({ length: 8 }, () => login(b.port)));
  await b.ready();
  const frozen = proxy.openConnections(); proxy.freezeExisting();
  const s = performance.now(); const at = () => Math.round((performance.now() - s) / 100) / 10;
  await Bun.sleep(wait * 1000);
  const ends: { from: number; to: number; r: number }[] = []; const jobs: Promise<void>[] = []; const ready: string[] = [];
  for (let i = 0; i < 40; i++) { const from = at(); jobs.push(login(b.port).then(({ r }) => { ends.push({ from, to: at(), r }); })); if (i % 5 === 0) ready.push(`${from}:${(await b.ready()).split('/')[0]}`); await Bun.sleep(1000); }
  await Promise.all(jobs);
  const bad = ends.filter((e) => e.r !== 401);
  say(`막힘 뒤 ${wait}초부터 요청: 얼린 연결 ${frozen}, 요청 ${ends.length}개 가운데 실패 ${bad.length}개, 실패로 끝난 요청이 시작된 때 ${Math.min(...bad.map((e) => e.from))}~${Math.max(...bad.map((e) => e.from))}초, 첫 성공 시작 ${Math.min(...ends.filter((e) => e.r === 401).map((e) => e.from))}초, 점검 ${ready.join(' ')}, 경고 ${b.warns()}`);
  b.child.kill('SIGKILL'); await b.child.exited; proxy.stop();
}, 110_000);
