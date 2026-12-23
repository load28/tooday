import { join } from 'node:path';
import { type Page, startChrome, waitFor } from './chrome.ts';
const repo = join(import.meta.dir, '..');
const arm = process.argv[2] ?? '';
const REPS = Number(process.argv[3] ?? 3);
const web = 'http://app.tooday.test:3000', api = 'http://api.tooday.test:3002';
const out = (x: string) => console.log(`## [${arm}] ${x}`);
const hold = new Map<string, number>(); let log: string[] = []; let t0 = performance.now();
const at = () => Math.round(performance.now() - t0);
Bun.serve({ port: 3002, idleTimeout: 255, async fetch(req) {
  const u = new URL(req.url); const n = u.pathname.replace('/trpc/', '');
  const r = await fetch(`http://localhost:3012${u.pathname}${u.search}`, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : await req.arrayBuffer(), redirect: 'manual', decompress: false } as RequestInit).catch(() => undefined);
  if (!r) return new Response(null, { status: 502 });
  if (u.pathname.includes('events')) return new Response(r.body, { status: r.status, headers: r.headers });
  const body = await r.arrayBuffer();
  if (n.startsWith('auth.') && req.method === 'POST') {
    log.push(`${n}:${r.status}@${at()}`);
    const ms = hold.get(n);
    if (ms) { hold.delete(n); await Bun.sleep(ms); log.push(`${n} 답 보냄@${at()}${req.signal.aborted ? '(끊김)' : ''}`); }
  }
  return new Response(body, { status: r.status, headers: r.headers });
} });
const bff = Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: join(repo, 'apps/bff'), env: { PATH: process.env.PATH, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3012', BFF_ALLOWED_ORIGINS: web }, stdout: 'ignore', stderr: 'inherit' });
await waitFor(async () => { const r = await fetch('http://localhost:3012/ready'); if (!r.ok) throw new Error('x'); });
const server = Bun.spawn(['node', '.output/server/index.mjs'], { cwd: join(repo, 'apps/web'), env: { PATH: process.env.PATH, PORT: '3000', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3012' }, stdout: 'ignore', stderr: 'ignore' });
await waitFor(async () => { const r = await fetch('http://localhost:3000/login'); if (!r.ok) throw new Error('x'); });
const redis = new Bun.RedisClient(process.env.REDIS_TEST_URL!);
const text = async (p: Page) => String(await p.evaluate(`(document.body?.innerText ?? '')`).catch(() => ''));
const until = async (ok: () => Promise<boolean>, ms = 15_000) => { const s = performance.now(); while (performance.now() - s < ms) { if (await ok().catch(() => false)) return Math.round(performance.now() - s); await Bun.sleep(20); } return -1; };
const sees = (p: Page, t: string, ms?: number) => until(async () => (await text(p)).includes(t), ms);
const post = (p: Page, proc: string, body: object) => p.evaluate(`fetch('${api}/trpc/${proc}', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(body)}) }).then((r) => r.status)`);
const who = (p: Page) => p.evaluate(`fetch('${api}/trpc/auth.getCurrentUser', { credentials: 'include' }).then(async (r) => r.status + ' ' + ((await r.json()).result?.data?.user?.name ?? '없음'))`);
const path = (p: Page) => p.evaluate('location.pathname');
const go = (p: Page, to: string) => p.evaluate(`(window.__TSR_ROUTER__.navigate({ to: '${to}' }), 0)`);
const user = (name: string) => ({ email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name });
const native = async (proc: string, body: object) => (await (await fetch(`http://localhost:3012/trpc/${proc}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native' }, body: JSON.stringify(body) })).json()).result?.data;
const login = async (p: Page, u: { email: string; password: string }) => { await p.type('email', u.email); await p.type('password', u.password); await p.press('로그인'); };
const pressLast = (p: Page, label: string) => waitFor(() => p.evaluate(`(() => { const b = [...document.querySelectorAll('button')].filter((x) => x.innerText.trim() === '${label}' && !x.disabled); if (b.length < 2) throw new Error('확인 단추가 없다'); b.at(-1).click(); })()`));
const arrived = (n: string, count = 1) => until(async () => log.filter((l) => l.startsWith(`${n}:`)).length >= count);
type Raw = Page & { send(m: string, p?: object): Promise<unknown> };

const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const A = await chrome.openPage(); const B = await chrome.openPage();
async function fresh() {
  await redis.send('FLUSHALL', []); hold.clear();
  await A.open('about:blank'); await B.open('about:blank'); await B.open(`${web}/login`); await sees(B, '가입하기');
  for (const c of ['tooday_access', 'tooday_refresh']) await B.deleteCookie(c, api);
}
async function signedIn(one: { email: string; password: string }) {
  if (await post(B, 'auth.login', { email: one.email, password: one.password }) !== 200) throw new Error('login');
}
async function end(name: string, extra = '') {
  out(`${name}: 끝의 쿠키 주인 "${await who(B)}", 앞 탭 ${await path(A)}, 뒤 탭 ${await path(B)}${extra} | ${log.join(' / ')}`);
}
const begin = () => { log = []; t0 = performance.now(); };

for (let k = 0; k < REPS; k++) {
  { await fresh(); const one = user('하나'); await native('auth.signup', one); await B.open(`${web}/login`); await sees(B, '가입하기'); await signedIn(one);
    await A.open(`${web}/today`); await sees(A, '인사이트'); await Bun.sleep(600); await A.deleteCookie('tooday_access', api);
    begin(); hold.set('auth.refresh', 3000); await go(A, '/projects'); await arrived('auth.refresh');
    await login(B, { email: one.email, password: 'wrong-password' }); await arrived('auth.login'); await Bun.sleep(4000);
    await end('갱신을 끊은 로그인이 틀린 비밀번호', `, 앞 탭 화면 "${(await text(A)).replace(/\s+/g, ' ').slice(0, 40)}"`); }
  { await fresh(); const one = user('하나'); await native('auth.signup', one); await signedIn(one);
    await B.open(`${web}/settings`); await sees(B, '비밀번호 변경'); await A.open(`${web}/today`); await sees(A, '인사이트'); await Bun.sleep(600); await A.deleteCookie('tooday_access', api);
    begin(); hold.set('auth.refresh', 3000); await go(A, '/projects'); await arrived('auth.refresh');
    const s = performance.now(); await B.press('로그아웃'); await pressLast(B, '로그아웃'); await until(async () => (await path(B)) === '/login'); const took = Math.round(performance.now() - s); await Bun.sleep(4000);
    await end(`갱신을 끊은 로그아웃(${took}ms)`, `, 남은 쿠키 [${(await B.cookieNames(api)).join(',')}]`); }
  { await fresh(); const one = user('하나'); await native('auth.signup', one); await signedIn(one);
    await B.open(`${web}/settings`); await sees(B, '비밀번호 변경'); await A.open(`${web}/today`); await sees(A, '인사이트'); await Bun.sleep(600); await A.deleteCookie('tooday_access', api);
    begin(); hold.set('auth.refresh', 3000); await go(A, '/projects'); await arrived('auth.refresh');
    const next = crypto.randomUUID(); const s = performance.now(); await B.press('비밀번호 변경'); await B.type('current-password', one.password); await B.type('new-password', next); await B.press('변경하기');
    const done = await sees(B, '비밀번호를 바꿨어요'); const took = Math.round(performance.now() - s); await Bun.sleep(4000);
    await end(`갱신 중에 비밀번호 변경(${done < 0 ? '15초 안에 안 끝남' : `${took}ms`})`); }
  { await fresh(); const one = user('하나'); await native('auth.signup', one); const fresh2 = user('새사람');
    await A.open(`${web}/login`); await sees(A, '가입하기'); await B.open(`${web}/signup`); await sees(B, '회원가입');
    begin(); hold.set('auth.signup', 3000); await B.type('name', fresh2.name); await B.type('email', fresh2.email); await B.type('password', fresh2.password); await B.press('가입하기'); await arrived('auth.signup');
    await login(A, { email: one.email, password: 'wrong-password' }); await arrived('auth.login'); await Bun.sleep(500);
    const cut = (await text(B)).replace(/\s+/g, ' ').slice(-60); const where = await path(B);
    if (arm !== 'main') { await B.press('가입하기'); await arrived('auth.signup', 2); } await Bun.sleep(4000);
    await end(`끊긴 가입을 다시 누름(끊긴 뒤 화면 ${where} "${cut}")`); }
  { await fresh(); const one = user('하나'); await native('auth.signup', one);
    await A.open(`${web}/login`); await sees(A, '가입하기'); await signedIn(one); await B.open(`${web}/settings`); await sees(B, '비밀번호 변경'); await Bun.sleep(600);
    begin(); hold.set('auth.changePassword', 3000); const next = crypto.randomUUID(); await B.press('비밀번호 변경'); await B.type('current-password', one.password); await B.type('new-password', next); await B.press('변경하기'); await arrived('auth.changePassword');
    await login(A, { email: one.email, password: 'wrong-password' }); await arrived('auth.login'); await Bun.sleep(4000);
    const relogin = await post(A, 'auth.login', { email: one.email, password: next });
    log.push('(다시 로그인은 재는 쪽이 보냄)');
    const alert = await B.evaluate(`document.querySelector('[role=alert],[role=status]')?.innerText ?? ''`);
    await end(`비밀번호 변경을 틀린 로그인이 끊음, 변경 화면의 문구 "${alert}", 새 비밀번호로 로그인 ${relogin}, 그 앞의 세션은 오른쪽`); }
}
{ await fresh(); const one = user('하나'); await native('auth.signup', one);
  for (const p of [A, B]) await (p as Raw).send('Page.addScriptToEvaluateOnNewDocument', { source: "LockManager.prototype.request = () => Promise.reject(new DOMException('denied', 'SecurityError'))" });
  await B.open(`${web}/login`); await sees(B, '가입하기'); begin(); await login(B, one); const ok = await until(async () => (await path(B)) !== '/login', 8000);
  await B.deleteCookie('tooday_access', api); await go(B, '/projects'); await Bun.sleep(3000);
  await end(`Web Locks가 거절함, 로그인 ${ok < 0 ? '안 됨' : '됨'}`); }
await chrome.close();

const blocked = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' }, { profile: { content_settings: { exceptions: { cookies: { '[*.]app.tooday.test,*': { setting: 2 } } } } } });
{ await redis.send('FLUSHALL', []); const one = user('하나'); await native('auth.signup', one);
  const p = await blocked.openPage(); await p.open(`${web}/login`); await sees(p, '가입하기', 8000);
  const probe = await p.evaluate(`(async () => ({ lock: await navigator.locks.request('x', async () => '얻음').catch((e) => e.name), storage: (() => { try { localStorage.setItem('a', '1'); return '됨'; } catch (e) { return e.name; } })() }))()`);
  begin(); await login(p, one).catch(() => {}); await Bun.sleep(4000);
  out(`app의 저장소를 막은 Chrome: ${JSON.stringify(probe)}, 로그인 뒤 ${await path(p)}, 쿠키 주인 "${await who(p)}" | ${log.join(' / ')}`);
  const closing = await p.evaluate(`(async () => { const f = document.createElement('iframe'); f.src = '/login'; document.body.append(f); await new Promise((r) => { f.onload = r; setTimeout(r, 3000); }); const w = f.contentWindow; const locks = w.navigator.locks; const send = w.fetch.bind(w); f.remove(); const soon = (x) => Promise.race([Promise.resolve().then(x).then(() => '됨', (e) => e.name), new Promise((r) => setTimeout(() => r('답 없음'), 2000))]); return { lock: await soon(() => locks.request('y', async () => 1)), fetch: await soon(() => send('${api}/trpc/auth.getCurrentUser')) }; })()`).catch((e) => String(e));
  out(`떼어 낸 문서(저장소 막음): ${JSON.stringify(closing)}`); }
await blocked.close();
const plain = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
{ const p = await plain.openPage(); await p.open(`${web}/login`); await sees(p, '가입하기', 8000);
  const closing = await p.evaluate(`(async () => { const f = document.createElement('iframe'); document.body.append(f); const w = f.contentWindow; const locks = w.navigator.locks; const send = w.fetch.bind(w); f.remove(); const soon = (x) => Promise.race([Promise.resolve().then(x).then(() => '됨', (e) => e.name), new Promise((r) => setTimeout(() => r('답 없음'), 2000))]); return { lock: await soon(() => locks.request('y', async () => 1)), fetch: await soon(() => send('${api}/trpc/auth.getCurrentUser')) }; })()`).catch((e) => String(e));
  out(`떼어 낸 문서: ${JSON.stringify(closing)}`); }
await plain.close(); server.kill(); bff.kill(); process.exit(0);
