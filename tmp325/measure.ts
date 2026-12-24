import { join } from 'node:path';
import { type Page, startChrome, waitFor } from './chrome.ts';
const repo = join(import.meta.dir, '..');
const [arm = '', hosts = 'same', part = 'away', only = '/today'] = process.argv.slice(2);
const [webHost, apiHost] = hosts === 'same' ? ['localhost', 'localhost'] : ['app.tooday.test', 'api.tooday.test'];
const web = `http://${webHost}:3000`, api = `http://${apiHost}:3002`, other = 'http://127.0.0.1:3005/';
const out = (x: string) => console.log(`## [${arm} ${hosts} ${part}] ${x}`);
let streams = 0;
Bun.serve({ port: 3005, fetch: () => new Response('<p>다른 사이트</p>', { headers: { 'content-type': 'text/html; charset=utf-8' } }) });
Bun.serve({ port: 3002, idleTimeout: 255, async fetch(req) {
  const u = new URL(req.url); const sse = u.pathname.includes('events') && req.method === 'GET';
  if (part === 'quick' && !sse && req.method === 'GET') await Bun.sleep(Number(only));
  if (sse) { streams += 1; req.signal.addEventListener('abort', () => { streams -= 1; }); }
  const r = await fetch(`http://localhost:3012${u.pathname}${u.search}`, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : await req.arrayBuffer(), redirect: 'manual', decompress: false, signal: sse ? req.signal : undefined } as RequestInit).catch(() => undefined);
  if (!r) return new Response(null, { status: 502 });
  const headers = new Headers(r.headers);
  if (arm === 'csd' && req.method === 'POST' && u.pathname.includes('auth.logout')) headers.set('Clear-Site-Data', '"cache"');
  return new Response(r.body, { status: r.status, headers });
} });
const env = { PATH: process.env.PATH };
Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: join(repo, 'apps/bff'), env: { ...env, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3012', BFF_ALLOWED_ORIGINS: web, BFF_RATE_LIMIT_SIGNUP_IP: '100000', BFF_RATE_LIMIT_LOGIN_IP: '100000', BFF_RATE_LIMIT_REFRESH_IP: '100000' }, stdout: 'ignore', stderr: 'inherit' });
await waitFor(async () => { if (!(await fetch('http://localhost:3012/ready')).ok) throw new Error('x'); });
Bun.spawn(['node', '.output/server/index.mjs'], { cwd: join(repo, 'apps/web'), env: { ...env, PORT: '3000', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3012' }, stdout: 'ignore', stderr: 'ignore' });
await waitFor(async () => { if (!(await fetch('http://localhost:3000/login')).ok) throw new Error('x'); });
type Raw = Page & { send(m: string, p?: object): Promise<any> };
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const RECORD = `{
  let base = performance.now(), last, restored = false;
  addEventListener('pageshow', (e) => { if (e.persisted) { base = performance.now(); last = undefined; restored = true; window.__restored = true; } });
  const see = () => { const x = document.body?.innerText ?? ''; const s = location.host + location.pathname + (x.includes('오늘 업무') ? ' 업무' : '') + (x.includes('@tooday.app') ? ' 이메일' : ''); if (s !== last) { last = s; console.debug('§' + (restored ? '되살아남' : '새문서') + '@' + Math.round(performance.now() - base) + ' ' + s); } requestAnimationFrame(see); };
  requestAnimationFrame(see);
}`;
let frames: string[] = [];
(globalThis as any).__console = (id: string, x: string) => { if (id === (a as any).id && x.startsWith('§')) frames.push(x.slice(1)); };
let a = {} as Raw; a = (await chrome.openPage()) as Raw; const b = (await chrome.openPage()) as Raw;
await a.send('Page.addScriptToEvaluateOnNewDocument', { source: RECORD }); for (const p of [a, b]) await p.send('Network.enable'); await a.send('Page.bringToFront');
const text = async (p: Page) => String(await p.evaluate(`(document.body?.innerText ?? '') + ' ' + [...document.querySelectorAll('input')].map((x) => x.value).join(' ')`).catch(() => ''));
const until = async (p: Page, t: string, ms = 15_000) => { const s = performance.now(); while (performance.now() - s < ms) { if ((await text(p)).includes(t)) return Math.round(performance.now() - s); await Bun.sleep(5); } return -1; };
const back = () => a.evaluate('(setTimeout(() => history.back(), 0), 0)');
const live = (p: Page) => waitFor(async () => { if (!(await p.evaluate(`[...document.querySelectorAll('button, a, input')].some((x) => Object.keys(x).some((k) => k.startsWith('__reactProps')))`))) throw new Error('아직'); });
let token = '';
const call = async (proc: string, body?: object) => { const r = await fetch(`http://localhost:3012/trpc/${proc}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); if (!r.ok) throw new Error(`${proc} ${r.status}`); return (await r.json()).result.data; };
const fromWeb = (p: Page, proc: string, body: object) => p.evaluate(`fetch('${api}/trpc/${proc}', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(body)}) }).then((r) => r.status)`);
async function signedIn() {
  token = ''; const u = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' };
  token = (await call('auth.signup', u)).accessToken; await call('task.create', { title: '오늘 업무', projectId: null, date: new Date().toISOString().slice(0, 10), startAt: '09:00', durationMin: 30 });
  await a.open(`${web}/login`); await until(a, '가입하기'); const s = await fromWeb(a, 'auth.login', u); if (s !== 200) throw new Error(`login ${s}`);
}
const READY = { '/today': '오늘 업무', '/projects': '인사이트', '/tasks/new': '만들기', '/settings': '@tooday.app' } as Record<string, string>;
const visit = async (path: string) => { await a.open(`${web}${path}`); if ((await until(a, READY[path]!)) < 0) throw new Error(path); await live(a); await Bun.sleep(700); };
const why = async () => String(await a.evaluate(`(() => { const r = performance.getEntriesByType('navigation')[0]?.notRestoredReasons; return window.__restored ? '되살아남' : '새로 엶 ' + JSON.stringify((r?.reasons ?? []).map((x) => x.reason)); })()`));
if (part === 'away') {
  await signedIn();
  for (const path of [only]) for (const [secs, reps] of [[0.3, 3], [3, 3], [7, 3], [20, 1], [70, 1]] as const) {
    const sum: string[] = [];
    for (let i = 0; i < reps; i++) {
      await visit(path); if (path === '/tasks/new') await a.type('title', '쓰던 글'); await Bun.sleep(200); const left = streams;
      await a.open(other); await Bun.sleep(secs * 1000); const kept = streams; await back(); const took = await until(a, READY[path]!); await Bun.sleep(900);
      sum.push(`${await why()} ${took}ms SSE ${left}→${kept}${path === '/tasks/new' ? ((await text(a)).includes('쓰던 글') ? ' 글 남음' : ' 글 없음') : ''}`);
    }
    out(`${path} ${secs}초 뒤: ${sum.join(' | ')}`);
  }
}
if (part === 'leak') {
  const ways = {
    '이 탭의 단추': async (path: string, wait: number) => { await visit(path); await visit('/projects'); await Bun.sleep(wait); await a.evaluate(`(window.__TSR_ROUTER__.navigate({ to: '/settings' }), 0)`); await until(a, '모든 기기에서'); await a.press('로그아웃'); await Bun.sleep(400); await a.evaluate(`([...document.querySelectorAll('button')].filter((x) => x.innerText.trim() === '로그아웃').at(-1)?.click(), 0)`); if ((await until(a, '가입하기')) < 0) throw new Error('단추'); return 3; },
    '다른 탭에서 로그아웃': async (path: string, wait: number) => { await visit(path); await a.open(other); await b.open(`${web}/login`); await Bun.sleep(wait); if ((await fromWeb(b, 'auth.logout', {})) !== 200) throw new Error('logout'); await b.open('about:blank'); return 1; },
    '다른 기기에서 모두 로그아웃': async (path: string, wait: number) => { await visit(path); await a.open(other); await Bun.sleep(wait); await call('auth.logoutAll'); return 1; },
    '만료': async (path: string, wait: number) => { await visit(path); await a.open(other); await Bun.sleep(wait); for (const n of ['tooday_access', 'tooday_refresh']) await a.deleteCookie(n, api); return 1; },
  };
  for (const path of [only]) for (const [name, end] of Object.entries(ways)) for (const wait of [0, 8000]) {
    const sum: string[] = [];
    for (let i = 0; i < 2; i++) {
      await a.open('about:blank'); await signedIn(); const backs = await end(path, wait); await Bun.sleep(300);
      for (let k = 0; k < backs; k++) { frames = []; await back(); await Bun.sleep(backs > 1 ? 2000 : 7500); sum.push(`${i + 1}-${k + 1}: ${frames.map((x) => x.replaceAll(webHost!, '').replaceAll(':3000', '')).join(' → ') || '그대로'}`); }
    }
    out(`${path} ${name} ${wait / 1000}초: ${sum.join(' | ')}`);
  }
}
if (part === 'quick') {
  await signedIn(); const sum: Record<string, number> = {};
  for (let i = 0; i < 30; i++) {
    await a.open('about:blank'); await waitFor(async () => { if (streams) throw new Error('x'); });
    await a.open(`${web}/projects`); await waitFor(async () => { if (!streams) throw new Error('x'); });
    const read = await a.evaluate(`performance.getEntriesByType('resource').some(({ name }) => name.startsWith('${api}/trpc/'))`);
    await a.open(other); await Bun.sleep(400); const kept = streams; await back(); await until(a, '인사이트'); await Bun.sleep(100);
    const key = `떠날 때 API의 답 ${read ? '받음' : '없음'}: ${String(await why()).split(' ')[0]}, 0.4초 뒤 SSE ${kept}`; sum[key] = (sum[key] ?? 0) + 1;
  }
  out(JSON.stringify(sum));
}
await chrome.close(); process.exit(0);
