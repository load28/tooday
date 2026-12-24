import { execFileSync } from 'node:child_process';
import { startFreezableProxy } from '../apps/bff/src/platform/redis/testing.ts';
const [label, fault, secArg = '20', mode = 'usual'] = process.argv.slice(2);
const sec = Number(secArg);
const say = (text: string) => console.log(`## [${label} ${fault} ${sec}s ${mode}] ${text}`);
const api = 'http://localhost:3002';
const head = { 'content-type': 'application/json', origin: 'http://localhost:3000' };
const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const pg = docker('ps', '-q', '--filter', 'publish=5432');
const psql = (q: string) => docker('exec', pg, 'psql', '-U', 'postgres', '-d', 'tooday_test', '-Atc', q);
const proxy = fault === 'halfopen' ? startFreezableProxy(process.env.PG_TEST_URL!) : null;
const logFile = `/tmp/${label}-${fault}-${sec}-${mode}.log`;
const child = Bun.spawn([process.execPath, 'src/index.ts'], {
  cwd: 'apps/bff',
  env: { ...process.env, NODE_ENV: 'development', BFF_LOG_FORMAT: 'json', BFF_PORT: '3002', DATABASE_URL: proxy?.url ?? process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_ALLOWED_ORIGINS: 'http://localhost:3000', BFF_RATE_LIMIT_SIGNUP_IP: '100000', BFF_RATE_LIMIT_TRPC_ANON: '100000', BFF_RATE_LIMIT_TRPC_USER: '100000' },
  stdout: Bun.file(logFile), stderr: 'inherit',
});
for (let i = 0; i < 100; i++) { if (await fetch(`${api}/ready`).then((r) => r.ok, () => false)) break; await Bun.sleep(200); }
const jar = (r: Response) => r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const cookies: string[] = [];
for (let i = 0; i < 20; i++) cookies.push(jar(await fetch(`${api}/trpc/auth.signup`, { method: 'POST', headers: head, body: JSON.stringify({ email: `p${Date.now()}x${i}@tooday.app`, name: '하나', password: `correct-horse-${Date.now()}`, signupKey: crypto.randomUUID() }) })));
const t0 = performance.now();
const at = () => Math.round((performance.now() - t0) / 100) / 10;
let going = true;
let phase = 'before';
const tally: Record<string, number> = {};
const snap = `${api}/trpc/task.snapshot?input=${encodeURIComponent(JSON.stringify({ kind: 'range', from: '2026-12-21', to: '2026-12-27' }))}`;
const load = cookies.flatMap((cookie) => [0, 1].map(async () => {
  while (going) {
    const started = phase;
    const status = await fetch(snap, { headers: { ...head, cookie }, signal: AbortSignal.timeout(35_000) }).then(async (r) => { await r.text(); return r.status; }, () => 0);
    tally[`${started}:${status}`] = (tally[`${started}:${status}`] ?? 0) + 1;
    await Bun.sleep(200);
  }
}));
const probes: { who: string; from: number; ms: number; status: number }[] = [];
const out: Record<string, number> = {};
const prober = (who: string, everyMs: number, limitMs: number, down: number, up: number, firstMs: number) => {
  let fails = 0, oks = 0, inside = true, since = 0;
  const probe = async () => {
    const from = at(); const s = performance.now();
    const status = await fetch(`${api}/ready`, { signal: AbortSignal.timeout(limitMs) }).then((r) => r.status, () => 0);
    probes.push({ who, from, ms: Math.round(performance.now() - s), status });
    if (status === 200) { oks++; fails = 0; if (!inside && oks >= up) { inside = true; out[who] = (out[who] ?? 0) + at() - since; say(`${who} ${at()}초에 돌아옴`); } }
    else { fails++; oks = 0; if (inside && fails >= down) { inside = false; since = at(); say(`${who} ${at()}초에 빠짐`); } }
  };
  let timer: Timer;
  setTimeout(() => { void probe(); timer = setInterval(probe, everyMs); }, firstMs);
  return () => clearInterval(timer);
};
const stops = mode === 'overlap'
  ? [prober('quarter', 250, 5000, 2, 1, 0)]
  : [prober('kubelet', 5000, 3000, 2, 1, 1000), prober('alb1', 10000, 5000, 2, 2, 1700), prober('alb2', 10000, 5000, 2, 2, 2400), prober('alb3', 10000, 5000, 2, 2, 6200)];
await Bun.sleep(8000);
phase = 'during';
const faultAt = at();
let restored = 0;
if (fault === 'lock') {
  const holder = Bun.spawn(['docker', 'exec', pg, 'psql', '-U', 'postgres', '-d', 'tooday_test', '-Atc', `begin; lock table tasks in access exclusive mode; select pg_sleep(${sec}); commit;`], { stdout: 'ignore' });
  await Bun.sleep(Math.min(3000, sec * 500));
  say(`잠긴 동안 BFF의 연결 ${psql("select count(*) from pg_stat_activity where client_addr is not null and datname = 'tooday_test'")}개`);
  await holder.exited;
} else if (fault === 'pause') { docker('pause', pg); await Bun.sleep(sec * 1000); docker('unpause', pg); }
else if (fault === 'stop') { docker('stop', '-t', '1', pg); await Bun.sleep(sec * 1000); docker('start', pg); for (;;) { try { docker('exec', pg, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'); break; } catch { await Bun.sleep(100); } } }
else if (fault === 'halfopen') { say(`얼린 연결 ${proxy!.openConnections()}개`); proxy!.freezeExisting(); }
restored = at(); phase = 'after';
await Bun.sleep(fault === 'halfopen' ? 45_000 : 25_000);
going = false; for (const stop of stops) stop();
await Promise.all(load);
say(`장애 ${faultAt}초부터 ${restored}초까지`);
const line = (p: (typeof probes)[number]) => `${p.from}s:${p.status}/${p.ms}ms`;
if (mode === 'overlap') {
  const during = probes.filter((p) => p.from >= faultAt && p.from < restored); const after = probes.filter((p) => p.from >= restored);
  const count = (list: typeof probes) => JSON.stringify(list.reduce<Record<string, number>>((n, p) => ({ ...n, [p.status]: (n[p.status] ?? 0) + 1 }), {}));
  say(`장애 동안 시작한 점검 ${count(during)}, 가장 오래 ${Math.max(...during.map((p) => p.ms))}ms; 그 뒤 ${count(after)}`);
  say(`회복 뒤 503 ${after.filter((p) => p.status !== 200).map(line).join(' ') || '없음'}; 첫 200 ${line(after.find((p) => p.status === 200)!)}`);
  say(`장애 뒤 처음 503으로 끝난 점검 ${line(probes.find((p) => p.from >= faultAt - 0.3 && p.status !== 200) ?? { who: '', from: -1, ms: 0, status: 0 })}`);
} else for (const who of new Set(probes.map((p) => p.who))) say(`${who}: ${probes.filter((p) => p.who === who).map(line).join(' ')}`);
say(`빠진 시간 ${JSON.stringify(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Number(v.toFixed(1))])))}`);
say(`조회 ${JSON.stringify(tally)}`);
child.kill('SIGTERM'); await child.exited;
const logs: Record<string, number> = {};
for (const row of (await Bun.file(logFile).text()).split('\n').filter(Boolean)) { try { const r = JSON.parse(row); if (r.level !== 'info') { const k = `${r.message}${r.timeoutMs ? ` ${r.timeoutMs}` : ''}`; logs[k] = (logs[k] ?? 0) + 1; } } catch {} }
say(`경고 ${JSON.stringify(logs)}`);
process.exit(0);
