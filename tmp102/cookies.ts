import { join } from 'node:path';
import { type Page, startChrome, waitFor } from '../scripts/chrome.ts';
const repo = join(import.meta.dir, '..');
const arm = process.argv[2] ?? '';
const web = 'http://app.tooday.test:3000', api = 'http://api.tooday.test:3002';
const out = (x: string) => console.log(`## [${arm}] ${x}`);
let holdMs = 0; let log: string[] = []; let t0 = performance.now();
const at = () => Math.round(performance.now() - t0);
Bun.serve({ port: 3002, idleTimeout: 255, async fetch(req) {
  const u = new URL(req.url); const n = u.pathname.replace('/trpc/', '');
  const r = await fetch(`http://localhost:3012${u.pathname}${u.search}`, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : await req.arrayBuffer(), redirect: 'manual', signal: req.signal, decompress: false } as RequestInit).catch(() => undefined);
  if (!r) return new Response(null, { status: 502 });
  if (u.pathname.includes('events')) return new Response(r.body, { status: r.status, headers: r.headers });
  const body = await r.arrayBuffer();
  const auth = n.startsWith('auth.') && req.method === 'POST';
  if (auth) log.push(`${n}:${r.status} 받음${at()}`);
  if (n === 'auth.refresh' && req.method === 'POST' && holdMs) { const ms = holdMs; holdMs = 0; await Bun.sleep(ms); log.push(`refresh 답 보냄${at()}${req.signal.aborted ? '(끊김)' : ''}`); }
  return new Response(body, { status: r.status, headers: r.headers });
} });
const bff = Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: join(repo, 'apps/bff'), env: { PATH: process.env.PATH, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3012', BFF_ALLOWED_ORIGINS: web }, stdout: 'ignore', stderr: 'inherit' });
await waitFor(async () => { const r = await fetch('http://localhost:3012/ready'); if (!r.ok) throw new Error('x'); });
const server = Bun.spawn(['node', '.output/server/index.mjs'], { cwd: join(repo, 'apps/web'), env: { PATH: process.env.PATH, PORT: '3000', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3012' }, stdout: 'ignore', stderr: 'ignore' });
await waitFor(async () => { const r = await fetch('http://localhost:3000/login'); if (!r.ok) throw new Error('x'); });
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const redis = new Bun.RedisClient(process.env.REDIS_TEST_URL!);
const A = await chrome.openPage(), B = await chrome.openPage();
const text = async (p: Page) => String(await p.evaluate(`(document.body?.innerText ?? '')`).catch(() => ''));
const until = async (p: Page, ok: () => Promise<boolean>, ms = 40_000) => { const s = performance.now(); while (performance.now() - s < ms) { if (await ok().catch(() => false)) return Math.round(performance.now() - s); await Bun.sleep(20); } return -1; };
const sees = (p: Page, t: string, ms?: number) => until(p, async () => (await text(p)).includes(t), ms);
const post = (p: Page, proc: string, body: object) => p.evaluate(`fetch('${api}/trpc/${proc}', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(body)}) }).then((r) => r.status)`);
const who = (p: Page) => p.evaluate(`fetch('${api}/trpc/auth.getCurrentUser', { credentials: 'include' }).then(async (r) => r.status + ' ' + ((await r.json()).result?.data?.user?.name ?? '없음'))`);
const path = (p: Page) => p.evaluate('location.pathname');
const go = (p: Page, to: string) => p.evaluate(`(window.__TSR_ROUTER__.navigate({ to: '${to}' }), 0)`);
const user = (name: string) => ({ email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name });
const native = async (proc: string, body: object, token?: string) => (await (await fetch(`http://localhost:3012/trpc/${proc}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })).json()).result?.data;
async function login(p: Page, u: { email: string; password: string }) { await p.type('email', u.email); await p.type('password', u.password); await p.press('로그인'); }
async function setup(revoked: boolean) {
  await redis.send('FLUSHALL', []); holdMs = 0;
  const one = user('하나'), two = user('둘');
  await native('auth.signup', two);
  const mine = await native('auth.signup', one);
  await A.open('about:blank'); await B.open(`${web}/login`); await sees(B, '가입하기');
  for (const c of ['tooday_access', 'tooday_refresh']) await B.deleteCookie(c, api);
  await B.open(`${web}/login`); await sees(B, '가입하기');
  if (await post(B, 'auth.login', { email: one.email, password: one.password }) !== 200) throw new Error('login');
  await A.open(`${web}/today`); await sees(A, '인사이트'); await Bun.sleep(800);
  await A.deleteCookie('tooday_access', api);
  if (revoked) await native('auth.logoutAll', {}, mine.accessToken);
  await Bun.sleep(200);
  log = []; t0 = performance.now();
  return { one, two };
}
for (const [label, revoked, hold] of [['갱신 성공의 늦은 답', false, 3000], ['갱신 거절(401)의 늦은 답', true, 3000], ['갱신 성공, 붙잡지 않음', false, 1], ['갱신 거절, 붙잡지 않음', true, 1], ['갱신 성공의 답이 12초', false, 12000]] as const) for (let k = 0; k < 2; k++) {
  const { two } = await setup(revoked);
  holdMs = hold; await go(A, '/projects');
  await until(A, async () => log.length > 0, 5000);
  const s = performance.now(); await login(B, two);
  const opened = await until(B, async () => (await path(B)) !== '/login'); const took = Math.round(performance.now() - s);
  await Bun.sleep(Math.max(0, hold - took) + 2500);
  out(`${label}: 로그인 단추부터 화면까지 ${opened < 0 ? '안 열림' : `${took}ms`}, 끝의 쿠키 주인 "${await who(B)}", 로그인한 탭 ${await path(B)} "${(await text(B)).replace(/\s+/g, ' ').slice(0, 30)}", 앞 탭 ${await path(A)} | ${log.join(' / ')}`);
}
await chrome.close(); server.kill(); bff.kill(); process.exit(0);
