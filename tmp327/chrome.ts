import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { type Page, startChrome, waitFor } from '../scripts/chrome.ts';
const repo = join(import.meta.dir, '..'); const arm = process.argv[2] ?? '';
const part = process.argv[3] ?? 'a';
const web = 'http://app.tooday.test:3000', api = 'http://api.tooday.test:3002';
const out = (x: string) => console.log(`## [${arm}] ${x}`); const sh = (c: string) => execSync(c).toString().trim(); const box = sh('docker ps -aq --filter publish=6379');
let log: string[] = []; let t0 = performance.now(); const at = () => Math.round(performance.now() - t0); let seq = 0;
Bun.serve({ port: 3002, idleTimeout: 255, async fetch(req) {
  const u = new URL(req.url); const n = u.pathname.replace('/trpc/', ''); const auth = n.startsWith('auth.') && req.method === 'POST'; const id = ++seq;
  const raw = req.method === 'GET' ? undefined : await req.arrayBuffer(); const key = n === 'auth.refresh' && req.method === 'POST' && raw ? String(JSON.parse(new TextDecoder().decode(raw)).refreshKey ?? '').slice(0, 4) : '';
  if (auth) log.push(`#${id} ${n.slice(5)}${key && `(${key})`} 보냄${at()}`);
  const upstream = fetch(`http://localhost:3012${u.pathname}${u.search}`, { method: req.method, headers: req.headers, body: raw, redirect: 'manual', decompress: false, ...(u.pathname.includes('events') ? { signal: req.signal } : {}) } as RequestInit).catch(() => undefined);
  const r = await upstream; if (!r) return new Response(null, { status: 502 });
  if (u.pathname.includes('events')) return new Response(r.body, { status: r.status, headers: r.headers });
  const body = await r.arrayBuffer(); if (auth) log.push(`#${id} 답${r.status}@${at()}${req.signal.aborted ? '(끊긴 요청)' : ''}`);
  return new Response(body, { status: r.status, headers: r.headers });
} });
const bff = Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: join(repo, 'apps/bff'), env: { PATH: process.env.PATH, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3012', BFF_ALLOWED_ORIGINS: web, BFF_LOG_FORMAT: 'json', BFF_RATE_LIMIT_SIGNUP_IP: '10000', BFF_RATE_LIMIT_LOGIN_IP: '10000', BFF_RATE_LIMIT_REFRESH_IP: '10000' }, stdout: Bun.file('/tmp/bff.log'), stderr: 'inherit' });
await waitFor(async () => { const r = await fetch('http://localhost:3012/ready'); if (!r.ok) throw new Error('x'); });
const server = Bun.spawn(['node', '.output/server/index.mjs'], { cwd: join(repo, 'apps/web'), env: { PATH: process.env.PATH, PORT: '3000', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3012' }, stdout: 'ignore', stderr: 'ignore' });
await waitFor(async () => { const r = await fetch('http://localhost:3000/login'); if (!r.ok) throw new Error('x'); });
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const redis = new Bun.RedisClient(process.env.REDIS_TEST_URL!);
type Raw = Page & { send(m: string, p?: object): Promise<unknown> };
const text = async (p: Page) => String(await p.evaluate(`(document.body?.innerText ?? '')`).catch(() => ''));
const until = async (ok: () => Promise<boolean>, ms = 40_000) => { const s = performance.now(); while (performance.now() - s < ms) { if (await ok().catch(() => false)) return Math.round(performance.now() - s); await Bun.sleep(20); } return -1; };
const sees = (p: Page, t: string, ms?: number) => until(async () => (await text(p)).includes(t), ms);
const post = (p: Page, proc: string, body: object) => p.evaluate(`fetch('${api}/trpc/${proc}', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(body)}) }).then((r) => r.status)`);
const who = (p: Page) => p.evaluate(`fetch('${api}/trpc/auth.getCurrentUser', { credentials: 'include' }).then(async (r) => r.status + ' ' + ((await r.json()).result?.data?.user?.name ?? '없음'))`);
const path = (p: Page) => p.evaluate('location.pathname'); const go = (p: Page, to: string) => p.evaluate(`(window.__TSR_ROUTER__.navigate({ to: '${to}' }), 0)`);
const user = (name: string) => ({ email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name });
const native = async (proc: string, body: object) => (await (await fetch(`http://localhost:3012/trpc/${proc}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native' }, body: JSON.stringify(body) })).json()).result?.data;
const cookies = async (p: Page) => (await p.cookieNames(api)).filter((n) => n.startsWith('tooday')).length;
const alerts = () => Number(sh('grep -c auth_refresh_reuse_detected /tmp/bff.log || true'));
const NOLOCKS = "Object.defineProperty(Navigator.prototype, 'locks', { get: () => undefined });"; const NOSTORE = "Object.defineProperty(window, 'localStorage', { get: () => { throw new DOMException('denied', 'SecurityError'); } });";
async function run(label: string, times: number, how: { stop: number; block?: string; bOn: 'login' | 'app'; act(s: { A: Page; B: Page; one: ReturnType<typeof user>; two: ReturnType<typeof user> }): Promise<void>; bGoes?: boolean }) {
  for (let k = 0; k < times; k++) try {
    await redis.send('FLUSHALL', []); const A = await chrome.openPage(), B = await chrome.openPage();
    if (how.block) for (const p of [A, B]) await (p as Raw).send('Page.addScriptToEvaluateOnNewDocument', { source: how.block });
    const one = user('하나'), two = user('둘'); await native('auth.signup', two); await native('auth.signup', one);
    await B.open(`${web}/login`); await sees(B, '가입하기'); for (const c of ['tooday_access', 'tooday_refresh']) await B.deleteCookie(c, api); await B.open(`${web}/login`); await sees(B, '가입하기');
    if ((await post(B, 'auth.login', { email: one.email, password: one.password })) !== 200) throw new Error('login');
    await A.open(`${web}/today`); await sees(A, '인사이트'); if (how.bOn === 'app') { await B.open(`${web}/settings`); await sees(B, '로그아웃'); } await Bun.sleep(900);
    const refreshBefore = alerts(); await A.deleteCookie('tooday_access', api); await Bun.sleep(100); log = []; t0 = performance.now();
    if (how.stop) sh(`docker pause ${box}`); const timer = Bun.sleep(how.stop).then(() => { if (how.stop) sh(`docker unpause ${box}`); log.push(`돌아옴${at()}`); });
    await go(A, '/projects'); if (how.bGoes) await go(B, '/today'); await until(async () => log.some((l) => l.includes('refresh')), 5000);
    await how.act({ A, B, one, two }); await timer; await Bun.sleep(Math.max(0, 8000 - at()));
    const names = await cookies(B); const owner = await who(B); const events = log.join(' / ');
    out(`${label} | 끝의 쿠키 ${names}개, 주인 "${owner}" | 앞 탭 ${await path(A)} | 다른 탭 ${await path(B)} | 알림 ${alerts() - refreshBefore} | ${events}`);
    for (const p of [A, B]) await (p as Raw).send('Page.close').catch(() => {});
  } catch (e) { sh(`docker unpause ${box} 2>/dev/null || true`); out(`${label} 실패 ${String(e).slice(0, 200)} | ${log.join(' / ')}`); }
}
const login = async (p: Page, email: string, password: string) => { await p.type('email', email); await p.type('password', password); await p.press('로그인'); };
if (part === 'a') {
await run('갱신이 기다리는 사이 다른 탭에서 틀린 비밀번호', 4, { stop: 2500, bOn: 'login', act: async ({ B, one }) => { await Bun.sleep(300); await login(B, one.email, 'wrong-password-1'); } });
await run('갱신이 기다리는 사이 다른 계정 로그인(Redis가 멈춰 실패)', 4, { stop: 2500, bOn: 'login', act: async ({ B, two }) => { await Bun.sleep(300); await login(B, two.email, two.password); } });
await run('Redis가 돌아온 직후, 앞 갱신이 다음 물음을 기다릴 때 다른 계정 로그인', 4, { stop: 2150, bOn: 'login', act: async ({ B, two }) => { await until(async () => log.some((l) => l.startsWith('돌아옴')), 9000); await login(B, two.email, two.password); } });
await run('갱신이 기다리는 사이 다른 탭에서 로그아웃', 4, { stop: 2500, bOn: 'app', act: async ({ B }) => { await Bun.sleep(300); await B.evaluate(`[...document.querySelectorAll('button')].find((b) => b.innerText.trim() === '로그아웃').click()`); await sees(B, '로그아웃할까요'); await B.evaluate(`[...document.querySelectorAll('button')].filter((b) => b.innerText.trim() === '로그아웃').at(-1).click()`); } });
await run('갱신이 기다리는 사이 새로 고침', 4, { stop: 2500, bOn: 'login', act: async ({ A }) => { await Bun.sleep(1200); await A.open(`${web}/today`); } });
}
if (part === 'b') {
await run('두 탭이 함께 갱신, Web Locks 없음', 4, { stop: 2500, bOn: 'app', block: NOLOCKS, bGoes: true, act: async () => {} });
await run('두 탭이 함께 갱신, Web Locks와 localStorage 없음', 8, { stop: 2500, bOn: 'app', block: NOLOCKS + NOSTORE, bGoes: true, act: async () => {} });
await run('두 탭이 함께 갱신, Web Locks와 localStorage 없음, 멈추지 않음', 8, { stop: 0, bOn: 'app', block: NOLOCKS + NOSTORE, bGoes: true, act: async () => {} });
}
if (part === 'short') await run('두 탭이 함께 갱신, Web Locks와 localStorage 없음, 짧은 멈춤', 6, { stop: 900, bOn: 'app', block: NOLOCKS + NOSTORE, bGoes: true, act: async () => {} });
if (part === 'tabs') for (const count of [1, 3, 5]) for (const stop of [2500, 40000]) {
  await redis.send('FLUSHALL', []); const pages = await Promise.all(Array.from({ length: count }, () => chrome.openPage())); const first = pages[0]!; const one = user('하나'); await native('auth.signup', one);
  await first.open(`${web}/login`); await sees(first, '가입하기'); for (const c of ['tooday_access', 'tooday_refresh']) await first.deleteCookie(c, api);
  await first.open(`${web}/login`); await sees(first, '가입하기'); await post(first, 'auth.login', { email: one.email, password: one.password });
  for (const p of pages) { await p.open(`${web}/today`); await sees(p, '인사이트'); } await Bun.sleep(1500);
  await first.deleteCookie('tooday_access', api); await Bun.sleep(100); log = []; t0 = performance.now(); sh(`docker pause ${box}`); const timer = Bun.sleep(stop).then(() => { sh(`docker unpause ${box}`); log.push(`돌아옴${at()}`); });
  const took = await Promise.all(pages.map(async (p) => { await p.evaluate(`(window.__answered = null, fetch, 0)`); await go(p, '/projects'); const s = performance.now(); let shown = ''; await until(async () => { const t = await text(p); shown = t.replace(/\s+/g, ' ').slice(0, 60); return /문제가|오류|못했|실패|went wrong|다시 시도|몰려/.test(t); }, stop > 9000 ? 36_000 : 7000); return `${Math.round(performance.now() - s)}ms "${shown}"`; }));
  await timer; await Bun.sleep(1500); out(`탭 ${count}개, Redis ${stop}ms | 오류를 본 때 ${took.join(' ; ')} | 끝의 주인 ${await who(first)} | ${log.join(' / ')}`);
  for (const p of pages) await (p as Raw).send('Page.close').catch(() => {});
}
await chrome.close(); server.kill(); bff.kill(); process.exit(0);
