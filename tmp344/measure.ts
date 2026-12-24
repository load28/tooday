import { join } from 'node:path';
import { type Page, startChrome, waitFor } from '../scripts/chrome.ts';
const repo = join(import.meta.dir, '..');
const [arm = 'pr', hosts = 'diff', part = 'ends'] = process.argv.slice(2);
const webHost = hosts === 'same' ? 'localhost' : 'app.tooday.test', apiHost = hosts === 'same' ? 'localhost' : 'api.tooday.test';
const web = `http://${webHost}:3000`, api = `http://${apiHost}:3002`;
const out = (x: string) => console.log(`## [${arm} ${hosts} ${part}] ${x}`);
let streams = 0, delay = 0; const docs: string[] = [];
const sseEnds: number[] = [];
const pass = async (req: Request, port: number, signal?: AbortSignal) => {
  const u = new URL(req.url);
  const r = await fetch(`http://localhost:${port}${u.pathname}${u.search}`, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : await req.arrayBuffer(), redirect: 'manual', decompress: false, signal } as RequestInit).catch(() => undefined);
  return r ? new Response(r.body, { status: r.status, headers: r.headers }) : new Response(null, { status: 502 });
};
Bun.serve({ port: 3002, idleTimeout: 255, async fetch(req) {
  const u = new URL(req.url); const sse = u.pathname.includes('events') && req.method === 'GET';
  if (sse) { streams += 1; req.signal.addEventListener('abort', () => { streams -= 1; sseEnds.push(performance.now()); }); return pass(req, 3012, req.signal); }
  if (delay && u.pathname.startsWith('/trpc')) await Bun.sleep(delay);
  return pass(req, 3012);
} });
Bun.serve({ port: 3000, idleTimeout: 255, async fetch(req) {
  const u = new URL(req.url); if (req.headers.get('sec-fetch-dest') === 'document') docs.push(u.pathname);
  return pass(req, 3010);
} });
for (const p of [3010, 3012]) if (await fetch(`http://localhost:${p}/`).then(() => true, () => false)) throw new Error(`포트 ${p}에 앞 서버가 남아 있다`);
const env = { PATH: process.env.PATH };
const bff = Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: join(repo, 'apps/bff'), env: { ...env, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3012', BFF_ALLOWED_ORIGINS: web, BFF_RATE_LIMIT_SIGNUP_IP: '100000', BFF_RATE_LIMIT_LOGIN_IP: '100000' }, stdout: 'ignore', stderr: 'ignore' });
await waitFor(async () => { const r = await fetch('http://localhost:3012/ready'); if (!r.ok) throw new Error('x'); });
const site = Bun.spawn(['node', `${arm === 'both' ? '.output-pr' : arm === 'hide' ? '.output-main' : `.output-${arm}`}/server/index.mjs`], { cwd: join(repo, 'apps/web'), env: { ...env, PORT: '3010', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3012' }, stdout: 'ignore', stderr: 'ignore' });
await waitFor(async () => { const r = await fetch('http://localhost:3010/login'); if (!r.ok) throw new Error('x'); });

const text = `(document.body?.innerText ?? '') + ' ' + [...document.querySelectorAll('input')].map((x) => x.checkVisibility({ visibilityProperty: true }) ? x.value : '').join(' ')`;
const HIDE = `addEventListener('pagehide', () => { document.documentElement.style.visibility = 'hidden'; });
addEventListener('pageshow', (e) => { if (!e.persisted) return; fetch('${api}/trpc/auth.getCurrentUser', { credentials: 'include' }).then(async (r) => { const u = r.ok ? (await r.json()).result.data.user : null; if (u) document.documentElement.style.visibility = ''; else location.replace('/login'); }).catch(() => location.reload()); });`;
const AGAIN = `addEventListener('pagehide', (e) => { if (e.persisted) document.documentElement.style.visibility = 'hidden'; }); addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });`;
const WATCH = `{ window.shown = []; addEventListener('pageshow', (e) => { if (e.persisted) { window.restored = true; window.shown = []; } });
(function r() { const t = location.pathname + ' ' + ${text}; if (t !== window.shown.at(-1)) window.shown.push(t); requestAnimationFrame(r); })(); ${arm === 'hide' ? HIDE : arm === 'both' ? AGAIN : ''} 0 }`;
const today = new Date().toISOString().slice(0, 10);
type User = { email: string; password: string; name: string };
const native = async (proc: string, body: object, token = '') => { const r = await fetch(`http://localhost:3012/trpc/${proc}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${proc} ${r.status} ${await r.text()}`); return (await r.json()).result.data; };
const call = (page: Page, proc: string, body: object) => page.evaluate(`fetch('${api}/trpc/${proc}', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.status)`);
const has = (page: Page, t: string, ms = 20_000) => waitFor(async () => { const x = String(await page.evaluate(`location.pathname + ' ' + ${text}`)); if (!x.includes(t)) throw new Error(`"${t}" 없음: ${x.slice(0, 200)}`); }, ms);
const answered = (page: Page) => waitFor(async () => { if (!(await page.evaluate(`performance.getEntriesByType('resource').some(({ name, responseEnd }) => responseEnd > 0 && name.startsWith('${api}/'))`))) throw new Error('답 없음'); }, 8_000).catch(() => {});
const openDoc = async (page: Page, path: string, t: string) => { await page.open(`${web}${path}`); await page.evaluate(WATCH); await has(page, t); await answered(page); await Bun.sleep(500); };
async function newUser(page: Page) {
  const u: User = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' };
  const { accessToken } = await native('auth.signup', u); await native('task.create', { title: '비밀업무', projectId: null, date: today, startAt: '09:00', durationMin: 30 }, accessToken);
  await page.open(`${web}/login`); await has(page, '가입하기'); const s = await call(page, 'auth.login', u); if (s !== 200) throw new Error(`login ${s}`);
  return u;
}
const watch = async (page: Page, u: User, ms = 3000) => {
  const seen = new Set<string>(); let restored = false, last = ''; const s = performance.now();
  while (performance.now() - s < ms) {
    const r = (await page.evaluate(`({ shown: window.shown ?? window.seenTexts ?? [], now: location.pathname + ' ' + ${text}, restored: !!window.restored })`).catch(() => null)) as { shown: string[]; now: string; restored: boolean } | null;
    if (r) { restored ||= r.restored; last = r.now.split(' ')[0]!; for (const x of [...r.shown, r.now]) { if (x.includes('비밀업무')) seen.add('업무'); if (x.includes(u.email)) seen.add('이메일'); } }
    await Bun.sleep(10);
  }
  return `${restored ? '되살아남' : '새로 엶'}/${seen.size ? `보임(${[...seen]})` : '안 보임'}/끝 ${last}`;
};
const go = (page: Page, n: number) => page.evaluate(`{ window.shown = []; setTimeout(() => history.go(${n})); }`);
let chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
let page = await chrome.openPage();
const attempt = async (name: string, f: () => Promise<string>) => { try { out(`${name}: ${await f()}`); } catch (e) { out(`${name}: 측정 실패 ${String(e).slice(0, 300)}`); } };

if (part === 'ends' || part === 'nobf') {
  const pressLogout = async () => { await page.press('로그아웃'); await Bun.sleep(400); await page.evaluate(`([...document.querySelectorAll('button')].filter((x) => x.innerText.trim() === '로그아웃').at(-1).click(), 0)`); await has(page, '가입하기'); };
  const inTab: Record<string, (u: User) => Promise<void>> = {
    '로그아웃 단추': pressLogout,
    '모든 기기 단추': async () => { await page.press('모든 기기에서 로그아웃'); await Bun.sleep(400); await page.press('모두 로그아웃'); await has(page, '가입하기'); },
    '계정 삭제': async (u) => { await page.press('계정 삭제'); await Bun.sleep(400); await page.press('계속'); await page.type('password', u.password); await Bun.sleep(300); await page.press('영구 삭제'); await has(page, '가입하기'); },
  };
  for (const [name, end] of Object.entries(inTab)) for (let k = 0; k < 2; k++) await attempt(`이 탭에서 ${name} ${k}`, async () => {
    const u = await newUser(page); await openDoc(page, '/today', '비밀업무'); await openDoc(page, '/projects', '인사이트'); await openDoc(page, '/settings', u.email); await end(u); await Bun.sleep(300);
    const r: string[] = []; for (const n of [-1, -1, -1, 1, 1]) { await go(page, n); r.push(`${n < 0 ? '뒤' : '앞'} ${await watch(page, u, 2500)}`); } return r.join(' | ');
  });
  const away: Record<string, (u: User) => Promise<void>> = {
    '다른 탭': async () => { const other = await chrome.openPage(); await other.open(`${web}/login`); const s = await call(other, 'auth.logout', {}); if (s !== 200) throw new Error(`logout ${s}`); },
    '다른 기기': async (u) => { const { accessToken } = await native('auth.login', u); await native('auth.logoutAll', {}, accessToken); },
    '만료': async () => { await page.deleteCookie('tooday_access', api); await page.deleteCookie('tooday_refresh', api); },
  };
  for (const [name, end] of Object.entries(away)) for (const [path, t] of [['/today', '비밀업무'], ['/settings', '']] as const) for (const dir of ['뒤', '앞']) await attempt(`떠난 사이 ${name} ${path} ${dir}`, async () => {
    const u = await newUser(page);
    if (dir === '앞') await page.open('about:blank?front');
    await openDoc(page, path, t || u.email);
    if (dir === '뒤') await page.open('about:blank'); else { await go(page, -1); await waitFor(async () => { if ((await page.evaluate('location.href')) !== 'about:blank?front') throw new Error('아직'); }); }
    await Bun.sleep(400); await end(u); await Bun.sleep(400); await go(page, dir === '뒤' ? -1 : 1); return watch(page, u);
  });
}
if (part === 'early') {
  for (const d of [300]) for (const [name, end] of [['다른 기기', async (u: User) => { const { accessToken } = await native('auth.login', u); await native('auth.logoutAll', {}, accessToken); }], ['다른 탭', async () => { const o = await chrome.openPage(); await o.open(`${web}/login`); await call(o, 'auth.logout', {}); }]] as const) for (const path of ['/today', '/settings']) for (let k = 0; k < 2; k++) await attempt(`답 ${d}ms 전에 떠남, ${name}, ${path} ${k}`, async () => {
    delay = 0; const u = await newUser(page); await page.open('about:blank'); delay = d; await page.open(`${web}${path}`); await page.evaluate(WATCH);
    await waitFor(async () => { if (!(await page.evaluate(`Object.keys(document).some((k) => k.startsWith('__react')) || !!window.__TSR_ROUTER__`))) throw new Error('아직'); }); await Bun.sleep(d * 0.6);
    const before = String(await page.evaluate(text)).replace(/\s+/g, ' ').slice(0, 40); await page.open('about:blank'); await Bun.sleep(d * 3); delay = 0; await end(u); await Bun.sleep(300); await go(page, -1); return `떠날 때 "${before}" → ${await watch(page, u)}`;
  });
}
if (part === 'cost') {
  for (const wait of [2, 30, 58, 75]) for (const path of ['/tasks/new']) await attempt(`쓰던 글, ${wait}초 뒤 뒤로`, async () => {
    await newUser(page); await openDoc(page, path, '만들기'); await page.type('title', '쓰던 글'); await Bun.sleep(700); const s0 = streams; const left = performance.now(); sseEnds.length = 0; await page.open('about:blank'); await Bun.sleep(wait * 1000);
    const ended = sseEnds.map((x) => `${((x - left) / 1000).toFixed(1)}초`); const s1 = streams; await go(page, -1); const t0 = performance.now(); await has(page, '만들기'); const took = Math.round(performance.now() - t0); await Bun.sleep(800);
    const kept = String(await page.evaluate(text)).includes('쓰던 글'); const restored = await page.evaluate('!!window.restored');
    return `${restored ? '되살아남' : '새로 엶'}, 글 ${kept ? '남음' : '사라짐'}, ${took}ms, SSE 떠나기 전 ${s0} 돌아오기 전 ${s1} (닫힘 ${ended})`;
  });
  for (const [n, act] of [['새로 고침', async () => page.evaluate('{ setTimeout(() => location.reload()); }')]] as const) await attempt(`쓰던 글, ${n}`, async () => {
    await newUser(page); await openDoc(page, '/tasks/new', '만들기'); await page.type('title', '쓰던 글'); await Bun.sleep(700); await act(); await Bun.sleep(3000); return String(await page.evaluate(text)).includes('쓰던 글') ? '남음' : '사라짐';
  });
}
if (part === 'heads') {
  const u: User = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' }; const { accessToken } = await native('auth.signup', u);
  const cookie = `tooday_access=${accessToken}`; const show = async (label: string, path: string, init: RequestInit = {}) => { const r = await fetch(`http://localhost:3010${path}`, { redirect: 'manual', ...init }); const b = await r.text(); out(`${label} ${path}: ${r.status} cc=${r.headers.get('cache-control')} etag=${r.headers.get('etag')} vary=${r.headers.get('vary')} type=${r.headers.get('content-type')} email=${b.includes(u.email)}`); return b; };
  let html = '';
  for (const path of ['/login', '/signup', '/', '/today', '/settings', '/projects', '/tasks/new', '/tasks/00000000-0000-4000-8000-000000000000', '/no-such', '/robots.txt', '/assets/none.js', '/_serverFn/x', '/%E0%A4%A']) { const b = await show('쿠키 있음', path, { headers: { cookie } }); if (path === '/login') html = b; }
  await show('HEAD', '/settings', { method: 'HEAD', headers: { cookie } }); await show('POST', '/settings', { method: 'POST', headers: { cookie } });
  for (const f of [...new Set(html.match(/\/assets\/[\w.-]+/g) ?? [])].slice(0, 4)) await show('정적', f);
  const css = [...new Set(html.match(/\/assets\/[\w.-]+\.css/g) ?? [])][0]; if (css) { const c = await (await fetch(`http://localhost:3010${css}`)).text(); const w = c.match(/[\w./-]+\.woff2/)?.[0]; if (w) await show('폰트', w.startsWith('/') ? w : `/assets/${w.replace(/^\.\//, '')}`); }
  bff.kill(); await bff.exited; for (const path of ['/login', '/', '/settings']) await show('BFF 꺼짐', path, { headers: { cookie } });
}
await chrome.close(); bff.kill('SIGKILL'); site.kill('SIGKILL'); await Promise.all([bff.exited, site.exited]); process.exit(0);
