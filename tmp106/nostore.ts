import { join } from 'node:path';
import { type Page, startChrome, waitFor } from '../scripts/chrome.ts';
const repo = join(import.meta.dir, '..');
const [arm = '', webHost = 'localhost', apiHost = 'localhost', part = 'cost'] = process.argv.slice(2);
const web = `http://${webHost}:3000`, api = `http://${apiHost}:3002`;
const out = (x: string) => console.log(`## [${arm} ${webHost === apiHost ? '같은 호스트' : '다른 호스트'} ${part}] ${x}`);
let streams = 0;
Bun.serve({ port: 3002, idleTimeout: 255, async fetch(req) {
  const u = new URL(req.url); const sse = u.pathname.includes('events') && req.method === 'GET';
  if (sse) { streams += 1; req.signal.addEventListener('abort', () => { streams -= 1; }); }
  const r = await fetch(`http://localhost:3012${u.pathname}${u.search}`, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : await req.arrayBuffer(), redirect: 'manual', decompress: false, signal: sse ? req.signal : undefined } as RequestInit).catch(() => undefined);
  return r ? new Response(r.body, { status: r.status, headers: r.headers }) : new Response(null, { status: 502 });
} });
Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: join(repo, 'apps/bff'), env: { PATH: process.env.PATH, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3012', BFF_ALLOWED_ORIGINS: web, BFF_RATE_LIMIT_SIGNUP_IP: '100000', BFF_RATE_LIMIT_LOGIN_IP: '100000' }, stdout: 'ignore', stderr: 'inherit' });
await waitFor(async () => { const r = await fetch('http://localhost:3012/ready'); if (!r.ok) throw new Error('x'); });
Bun.spawn(['node', '.output/server/index.mjs'], { cwd: join(repo, 'apps/web'), env: { PATH: process.env.PATH, PORT: '3000', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3012' }, stdout: 'ignore', stderr: 'ignore' });
await waitFor(async () => { const r = await fetch('http://localhost:3000/login'); if (!r.ok) throw new Error('x'); });
type Raw = Page & { send(m: string, p?: object): Promise<unknown> };
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const page = (await chrome.openPage()) as Raw; await page.send('Network.enable');
const text = async () => String(await page.evaluate(`location.pathname + ' ' + (document.body?.innerText ?? '') + ' ' + [...document.querySelectorAll('input')].map((x) => x.value).join(' ')`).catch(() => '')).replace(/\s+/g, ' ');
const until = async (t: string, ms = 15_000) => { const s = performance.now(); while (performance.now() - s < ms) { if ((await text()).includes(t)) return Math.round(performance.now() - s); await Bun.sleep(5); } return -1; };
const back = () => page.evaluate('(setTimeout(() => history.back(), 0), 0)');
const go = (to: string) => page.evaluate(`(window.__TSR_ROUTER__.navigate({ to: '${to}' }), 0)`);
const mid = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const today = new Date().toISOString().slice(0, 10);
let token = '';
const call = async (proc: string, body?: object) => { const r = await fetch(`http://localhost:3012/trpc/${proc}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); if (!r.ok) throw new Error(`${proc} ${r.status}`); return (await r.json()).result.data; };
async function signedIn() {
  token = ''; const u = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' };
  token = (await call('auth.signup', u)).accessToken; await call('task.create', { title: '오늘 업무', projectId: null, date: today, startAt: '09:00', durationMin: 30 });
  await page.open(`${web}/login`); await until('가입하기');
  const s = await page.evaluate(`fetch('${api}/trpc/auth.login', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(u)}) }).then((r) => r.status)`); if (s !== 200) throw new Error(`login ${s}`);
}
const HOW = `(() => { const n = performance.getEntriesByType('navigation')[0]; const r = n?.notRestoredReasons; return (window.__left ? '되살아남' : '새로 엶') + (r ? ' ' + JSON.stringify((r.reasons ?? []).map((x) => x.reason)) : ''); })()`;
if (part === 'cost') {
  await signedIn();
  for (const latency of [0, 100, 300]) {
    const took: number[] = [], first: number[] = []; let how = '', typed = '';
    for (let i = 0; i < 9; i++) {
      await page.open('about:blank'); await page.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput: -1, uploadThroughput: -1 });
      const t0 = performance.now(); await page.open(`${web}/today`); await until('오늘 업무'); first.push(Math.round(performance.now() - t0)); await Bun.sleep(500);
      await page.evaluate('(window.__left = 1, 0)'); await page.open('about:blank'); await Bun.sleep(300); await back(); took.push(await until('오늘 업무')); how = String(await page.evaluate(HOW));
    }
    await page.open(`${web}/tasks/new`); await until('만들기'); await Bun.sleep(700); await page.type('title', '쓰던 글'); await page.open('about:blank'); await back(); await until('만들기'); await Bun.sleep(700); typed = (await text()).includes('쓰던 글') ? '남음' : '사라짐';
    out(`왕복 +${latency}ms: 뒤로 ${mid(took)}ms (${Math.min(...took)}~${Math.max(...took)}), 주소로 처음 엶 ${mid(first)}ms | ${how} | 쓰던 글 ${typed}`);
  }
}
if (part === 'seats') {
  await signedIn(); await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(1500); const before = streams; await page.open('about:blank'); const left: string[] = []; for (const s of [1, 5, 15]) { await Bun.sleep((s - (left.length ? Number(left.at(-1)!.split('초')[0]) : 0)) * 1000); left.push(`${s}초 ${streams}`); }
  out(`떠나기 전 SSE ${before}, 떠난 뒤 ${left.join(', ')}`);
  const took: number[] = []; for (let i = 0; i < 9; i++) { const t0 = performance.now(); await page.open(`${web}/${i % 2 ? 'today' : 'tasks/new'}`); await until(i % 2 ? '오늘 업무' : '만들기', 60_000); took.push(Math.round(performance.now() - t0)); await Bun.sleep(900); }
  out(`한 탭에서 아홉 번 새로 엶: ${took.join('/')}ms, 끝의 SSE ${streams}`);
}
if (part === 'after') {
  const watch = async (ms: number) => { const seen: string[] = []; const s = performance.now(); while (performance.now() - s < ms) { const x = await text(); const y = `${x.split(' ')[0]}${x.includes('오늘 업무') ? ' 업무 보임' : ''}`; if (y !== seen.at(-1)) seen.push(y); await Bun.sleep(15); } return seen.join('→'); };
  for (const [name, end] of [['로그아웃 단추', async () => { await go('/settings'); await until('로그아웃'); await Bun.sleep(500); const press = () => page.evaluate(`([...document.querySelectorAll('button')].filter((x) => x.innerText.trim() === '로그아웃').at(-1).click(), 0)`); await press(); await Bun.sleep(400); await press(); await until('가입하기'); }], ['다른 기기가 세션을 끝냄', async () => { await call('auth.logoutAll'); await page.deleteCookie('tooday_access', api); await go('/insights'); await until('가입하기'); }]] as const) for (let k = 0; k < 3; k++) {
    await page.open('about:blank'); await signedIn(); await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(700); await page.open(`${web}/projects`); await until('인사이트'); await Bun.sleep(700); await end(); await Bun.sleep(400);
    const steps: string[] = []; for (let i = 0; i < 3; i++) { await back(); steps.push(await watch(2500)); } out(`${name}: 뒤로 셋 ${steps.join(' | ')}`);
  }
}
if (part === 'heads') for (const path of ['/login', '/today', '/', '/no-such', '/robots.txt', '/favicon.ico']) { const r = await fetch(`http://localhost:3000${path}`, { redirect: 'manual' }); const html = await r.text(); const js = path === '/login' ? /src="(\/assets[^"]+)"|href="(\/assets[^"]+)"/.exec(html) : null; out(`${path}: ${r.status} ${r.headers.get('cache-control')}`); if (js) { const a = await fetch(`http://localhost:3000${js[1] ?? js[2]}`); out(`  정적 파일 ${a.status} ${a.headers.get('cache-control')}`); } }
await chrome.close(); process.exit(0);
