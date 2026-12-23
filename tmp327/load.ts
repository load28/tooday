import { execSync } from 'node:child_process';
import { RedisClient } from 'bun';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
const label = process.argv[2]; const api = 'http://localhost:3002/trpc';
const sh = (c: string) => execSync(c).toString().trim(); const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rbox = sh('docker ps -aq --filter publish=6379'), pbox = sh('docker ps -aq --filter publish=5432');
const redis = new RedisClient(process.env.REDIS_TEST_URL ?? '');
const store = new RedisRefreshTokenStore({ redis, idleTtlMs: 86_400_000, absoluteTtlMs: 86_400_000, reuseGraceMs: 20_000 });
const password = crypto.randomUUID(); const headers = { 'Content-Type': 'application/json', 'X-Client': 'native' };
const post = (p: string, input: object) => fetch(`${api}/${p}`, { method: 'POST', headers, body: JSON.stringify(input) });
const people: { id: string; token: string }[] = [];
for (let i = 0; i < 40; i++) { const r = await (await post('auth.signup', { email: `l${Date.now()}x${i}@tooday.app`, name: 'n', password, signupKey: crypto.randomUUID() })).json(); people.push({ id: r.result.data.user.id, token: r.result.data.accessToken }); }
const gets = async () => Number(String(await redis.send('INFO', ['commandstats'])).match(/cmdstat_get:calls=(\d+)/)?.[1] ?? 0);
const pct = (l: number[], p: number) => { l.sort((a, b) => a - b); return Math.round(l[Math.min(l.length - 1, Math.floor(l.length * p))] ?? 0); };
const RATE = Number(process.env.RATE ?? 200), READ = 60, TOTAL = 32;
for (const [what, stop] of [['none', 0], ['redis', 2500], ['redis', 8000], ['db', 2500], ['db', 8000]] as const) {
  const tokens: string[] = []; for (let i = 0; i < RATE * TOTAL; i += 500) tokens.push(...(await Promise.all(Array.from({ length: 500 }, (_, j) => store.issue(people[j % 40]!.id)))).map((s) => s.token));
  const g0 = await gets(); const T0 = performance.now(); const now = () => performance.now() - T0;
  const rows = { 갱신: [] as { at: number; ms: number; s: string }[], 조회: [] as { at: number; ms: number; s: string }[] };
  const fire = (kind: keyof typeof rows, f: () => Promise<Response>) => { const at = now(); return f().then(async (r) => { await r.arrayBuffer(); return String(r.status); }, () => '끊김').then((s) => { rows[kind].push({ at, ms: now() - at, s }); }); };
  const all: Promise<void>[] = []; let sent = 0, read = 0;
  const pump = setInterval(() => { const t = now() / 1000; if (t > TOTAL - 1) return; while (sent < t * RATE) { const token = tokens[sent++]!; all.push(fire('갱신', () => post('auth.refresh', { refreshToken: token }))); } while (read < t * READ) { const p = people[read++ % 40]!; all.push(fire('조회', () => fetch(`${api}/auth.getCurrentUser`, { headers: { 'X-Client': 'native', Authorization: `Bearer ${p.token}` } }))); } }, 5);
  await sleep(5000); const from = now(); if (stop) { const b = what === 'redis' ? rbox : pbox; sh(`docker pause ${b}`); await sleep(stop); sh(`docker unpause ${b}`); } const back = now();
  await sleep((TOTAL - 5) * 1000 - stop); clearInterval(pump); await Promise.all(all); await sleep(500);
  const say = (kind: keyof typeof rows) => { const l = rows[kind]; const part = (a: number, b: number) => { const x = l.filter((r) => r.at >= a && r.at < b); const s: Record<string, number> = {}; for (const r of x) s[r.s] = (s[r.s] ?? 0) + 1; return `${JSON.stringify(s)} p50 ${pct(x.map((r) => r.ms), 0.5)} p99 ${pct(x.map((r) => r.ms), 0.99)}`; };
    const late = l.filter((r) => r.at >= back && (r.ms > 300 || r.s !== '200')); return `${kind}: 앞 ${part(0, from)} / 멈춘 동안 ${part(from, back)} / 돌아온 뒤 ${part(back, 1e9)}, 돌아온 뒤 마지막으로 늦거나 실패한 요청 +${late.length ? Math.round(Math.max(...late.map((r) => r.at)) - back) : 0}ms (${late.length}개)`; };
  console.log(`## [${label} 꾸준한 부하 ${RATE}/초] ${what} ${stop}ms | ${say('갱신')} | ${say('조회')} | GET ${await gets() - g0} (갱신 ${sent}, 조회 ${read})`);
  await sleep(3000);
}
process.exit(0);
