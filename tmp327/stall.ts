import { execSync } from 'node:child_process';
const label = process.argv[2];
const api = 'http://localhost:3002/trpc';
const sh = (c: string) => execSync(c).toString().trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pg = sh('docker ps -aq --filter publish=5432');
type Mode = 'pass' | 'hold' | 'loseRotate' | 'lateRotate' | 'refuse';
let mode: Mode = 'pass', delay = 0, lateMs = 0, hits = 0, script = '';
const conns = new Set<any>();
const flushAll = () => { for (const c of conns) c.flush?.(); };
Bun.listen<any>({ hostname: '127.0.0.1', port: 6390, socket: {
  async open(client) {
    if (mode === 'refuse') { client.end(); return; }
    const c: any = { client, up: null, toUp: [] as Buffer[], toClient: [] as Buffer[], blocked: false };
    client.data = c; conns.add(c);
    c.flush = () => { if (mode === 'hold' || c.blocked || !c.up) return; for (const b of c.toUp.splice(0)) c.up.write(b); for (const b of c.toClient.splice(0)) client.write(b); };
    c.up = await Bun.connect({ hostname: '127.0.0.1', port: 6379, socket: { data(_s, d) { c.toClient.push(Buffer.from(d)); delay ? setTimeout(c.flush, delay) : c.flush(); }, close() { client.end(); }, error() {} } });
    c.flush();
  },
  data(client, d) {
    const c = client.data; if (!c) return; const b = Buffer.from(d); c.toUp.push(b);
    if ((mode === 'loseRotate' || mode === 'lateRotate') && b.toString().includes(script) && c.up) {
      const how = mode; mode = 'pass'; hits += 1; for (const x of c.toUp.splice(0)) c.up.write(x); c.blocked = true;
      if (how === 'loseRotate') setTimeout(() => { c.up.end(); client.end(); }, 60); else setTimeout(() => { c.blocked = false; c.flush(); }, lateMs);
      return;
    }
    delay ? setTimeout(c.flush, delay) : c.flush();
  },
  close(client) { const c = client.data; if (c) { conns.delete(c); c.up?.end(); } }, error() {},
} });
let n = 0; const password = crypto.randomUUID();
async function call(p: string, input: object | null, token?: string) {
  const t = performance.now(); const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-Client': 'native' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${api}/${p}`, input ? { method: 'POST', headers, body: JSON.stringify(input) } : { headers }).catch((e) => e as Error);
  return { status: res instanceof Error ? res.name : res.status, ms: Math.round(performance.now() - t), body: res instanceof Error ? null : await res.json() };
}
const user = async () => { const r = await call('auth.signup', { email: `s${Date.now()}x${n++}@tooday.app`, name: 'n', password, signupKey: crypto.randomUUID() }); if (!r.body?.result) throw new Error(JSON.stringify(r)); return r.body.result.data as { accessToken: string; refreshToken: string }; };
const key = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex');
const child = Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: 'apps/bff', env: { PATH: process.env.PATH, NODE_ENV: 'development', BFF_LOG_FORMAT: 'json', DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.SQLSTORE ? '' : 'redis://127.0.0.1:6390', BFF_ALLOWED_ORIGINS: 'http://localhost:3000', BFF_RATE_LIMIT_SIGNUP_IP: '100000', BFF_RATE_LIMIT_REFRESH_IP: '100000' }, stdout: Bun.file('/tmp/b.log'), stderr: 'inherit' });
for (let i = 0; i < 60; i++) { if (await fetch('http://localhost:3002/ready').then((r) => r.ok, () => false)) break; await sleep(500); }
const src = await Bun.file('apps/bff/src/modules/auth/adapters/redis.ts').text();
const lua = src.match(/const REVOKE_SESSION_LUA = `([\s\S]*?)`;/)![1]!; const rot = src.match(/const ROTATE_SCRIPT = redisScript\(`([\s\S]*?)`\);/)![1]!.replace('${REVOKE_SESSION_LUA}', lua);
script = new Bun.CryptoHasher('sha1').update(rot).digest('hex');
{ const u = await user(); console.log(`## [${label}] 평소 ${(await call('auth.refresh', { refreshToken: u.refreshToken })).status}`); }
const alerts = () => Number(sh("grep -c auth_refresh_reuse_detected /tmp/b.log || true"));
async function scenario(name: string, start: () => void, stop: () => void, ms: number, rounds = 3) {
  const out: string[] = [], after: string[] = [];
  for (let k = 0; k < rounds; k++) for (const keyed of [true, false]) {
    const u = await user(); const refreshKey = key(); const input = { refreshToken: u.refreshToken, ...(keyed ? { refreshKey } : {}) };
    const before = alerts(); start(); const timer = sleep(ms).then(stop);
    const r = await call('auth.refresh', input); await timer; await sleep(ms > 100 ? 1500 : 100);
    out.push(`${keyed ? '키' : '무'}${r.status}@${r.ms}`);
    if (r.status === 200) { const t = r.body.result.data; const next = await call('auth.refresh', { refreshToken: t.refreshToken }); const me = await call('auth.getCurrentUser', null, next.body?.result?.data.accessToken); after.push(`${next.status}/${me.body?.result?.data.user ? '로그인' : '없음'}`); }
    else { const again = await call('auth.refresh', input); after.push(`다시 ${again.status}`); }
    if (alerts() !== before) after.push(`알림${alerts() - before}`);
  }
  console.log(`## [${label}] ${name} | ${out.join(' ')} | 이어서 ${after.join(' ')}`);
}
const hold = (ms: number) => scenario(`Redis가 답하지 않음 ${ms}ms`, () => { mode = 'hold'; }, () => { mode = 'pass'; flushAll(); }, ms);
if (!process.env.SQLSTORE) {
  for (const ms of [500, 1500, 2500, 3800, 4500, 9000]) await hold(ms);
  await scenario('바꾸기의 답만 잃고 연결 끊김', () => { mode = 'loseRotate'; }, () => { mode = 'pass'; }, 50 + 3000);
  for (const ms of [1500, 2500]) { lateMs = ms; await scenario(`바꾸기의 답만 ${ms}ms 늦음`, () => { mode = 'lateRotate'; }, () => { mode = 'pass'; }, ms + 200); }
  console.log(`## [${label}] 바꾸기를 붙잡은 횟수 ${hits}`);
  await scenario('Redis 연결 거절 2500ms', () => { mode = 'refuse'; for (const c of conns) { c.up?.end(); c.client.end(); } }, () => { mode = 'pass'; }, 2500);
  for (const d of [150, 450, 550]) await scenario(`Redis가 늘 왕복 ${d * 2}ms 늦음`, () => { delay = d; }, () => { delay = 0; flushAll(); }, 9000, 2);
}
for (const ms of [2500, 6000, 12000]) await scenario(`DB만 답하지 않음 ${ms}ms`, () => { sh(`docker pause ${pg}`); }, () => { sh(`docker unpause ${pg}`); }, ms, 2);
child.kill(); process.exit(0);
