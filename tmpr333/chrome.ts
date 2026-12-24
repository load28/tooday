import { join } from 'node:path';
import { startChrome, waitFor, type Page } from '../scripts/chrome.ts';
const repo = join(import.meta.dir, '..');
const [arm = '', hosts = 'same', only = ''] = process.argv.slice(2);
const [webHost, apiHost] = hosts === 'same' ? ['localhost', 'localhost'] : ['app.tooday.test', 'api.tooday.test'];
const web = `http://${webHost}:3000`, api = `http://${apiHost}:3002`;
const out = (x: string) => console.log(`## [${arm} ${hosts}] ${x}`);
type Plan = 'before' | 'after' | '429' | 'hang' | 'pass';
let dead = false; let plan: Plan[] = []; let log: { n: string; at: number; status: string }[] = []; let t0 = performance.now();
const now = () => Math.round(performance.now() - t0);
const note = (n: string, at: number, status: string) => { log.push({ n: n.replace('task.', '').replace('auth.', ''), at, status }); };
const send = (port: number, u: URL, req: Request, body: ArrayBuffer | undefined) => fetch(`http://localhost:${port}${u.pathname}${u.search}`, { method: req.method, headers: req.headers, body, redirect: 'manual', signal: req.signal, decompress: false } as RequestInit);
const PODS = { a: 3012, b: 3013 };
Bun.serve({ port: 3002, idleTimeout: 255, async fetch(req) {
  const u = new URL(req.url), n = u.pathname.replace('/trpc/', ''), at = now();
  const cors = { 'access-control-allow-origin': web, 'access-control-allow-credentials': 'true' };
  const body = req.method === 'GET' || req.method === 'OPTIONS' ? undefined : await req.arrayBuffer();
  if (u.pathname.includes('events')) { const r = await send(PODS.b, u, req, body).catch(() => undefined); return r ? new Response(r.body, { status: r.status, headers: r.headers }) : new Response(null, { status: 502, headers: cors }); }
  const act = req.method === 'POST' && n === 'task.delete' ? (plan.shift() ?? 'pass') : 'pass';
  if (act === 'before' || act === '429') { const status = act === '429' ? 429 : 503; note(n, at, `${status}(받지 않음)`); return Response.json({ error: { message: 'x', code: -32603, data: { code: status === 429 ? 'TOO_MANY_REQUESTS' : 'SERVICE_UNAVAILABLE', httpStatus: status } } }, { status, headers: cors }); }
  const r = await send(dead ? PODS.b : PODS.a, u, req, body).catch(async () => { if (req.signal.aborted) return undefined; if (n === 'task.delete') { note(n, at, '502(Pod 죽음)'); dead = true; return undefined; } return send(PODS.b, u, req, body).catch(() => undefined); });
  const got = r ? await r.arrayBuffer().catch(() => undefined) : undefined;
  if (!r || !got) return new Response('{}', { status: 502, headers: cors });
  if (req.method !== 'OPTIONS') note(n, at, act === 'after' ? `${r.status}→답 잃음` : act === 'hang' ? `${r.status}→답 없음` : String(r.status));
  if (act === 'after') return new Response('{}', { status: 502, headers: cors });
  if (act === 'hang') { await new Promise((resolve) => req.signal.addEventListener('abort', resolve)); return new Response(null, { status: 499 }); }
  return new Response(got, { status: r.status, headers: r.headers });
} });
const startPod = async (port: number) => { const p = Bun.spawn(['bun', '--no-env-file', '--no-install', 'src/index.ts'], { cwd: join(repo, 'apps/bff'), env: { PATH: process.env.PATH, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: String(port), BFF_ALLOWED_ORIGINS: web }, stdout: 'ignore', stderr: 'inherit' }); await waitFor(async () => { const r = await fetch(`http://localhost:${port}/ready`); if (!r.ok) throw new Error('x'); }); return p; };
let podA = await startPod(PODS.a); const podB = await startPod(PODS.b);
const server = Bun.spawn(['node', '.output/server/index.mjs'], { cwd: join(repo, 'apps/web'), env: { PATH: process.env.PATH, PORT: '3000', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3002' }, stdout: 'ignore', stderr: 'ignore' });
await waitFor(async () => { const r = await fetch('http://localhost:3000/login'); if (!r.ok) throw new Error('x'); });
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' }), device = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const page = await chrome.openPage(), far = await device.openPage();
const redis = new Bun.RedisClient(process.env.REDIS_TEST_URL!);
const text = async (p: Page = page) => String(await p.evaluate(`(document.body?.innerText ?? '') + ' ' + [...document.querySelectorAll('input')].map((x) => x.value).join(' ')`).catch(() => '')).replace(/\s+/g, ' ').trim();
const until = async (t: string | RegExp, ms = 8000, p: Page = page) => { const s = performance.now(); while (performance.now() - s < ms) { const x = await text(p); if (typeof t === 'string' ? x.includes(t) : t.test(x)) return Math.round(performance.now() - s); await Bun.sleep(10); } return -1; };
const today = new Date().toISOString().slice(0, 10);
const call = async (cookie: string, proc: string, body: object, port = PODS.b) => fetch(`http://localhost:${port}/trpc/${proc}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: web, cookie }, body: JSON.stringify(body) });
const must = async (r: Promise<Response>) => { const x = await r; if (!x.ok) throw new Error(`${x.status} ${await x.text()}`); return x; };
const task = (title: string, projectId: string | null) => ({ id: crypto.randomUUID(), title, date: today, projectId, startAt: '09:00', durationMin: 30 });
const go = (to: string, params: object = {}, p: Page = page) => p.evaluate(`(window.__TSR_ROUTER__.navigate({ to: '${to}', params: ${JSON.stringify(params)} }), 0)`);
const said = () => log.filter(({ n }) => !n.startsWith('changes') && !n.startsWith('getCurrent')).map(({ n, at, status }) => `${n}@${at}:${status}`).join(' ');
const signIn = (p: Page, proc: string, user: object) => p.evaluate(`fetch('${api}/trpc/auth.${proc}', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(user)}) }).then((r) => r.status)`);
const person = () => ({ email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' });
const cookieOf = async (user: { email: string; password: string }) => { const r = await must(call('', 'auth.login', { email: user.email, password: user.password })); return r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '); };
async function fresh() {
  plan = []; await redis.send('FLUSHALL', []);
  const user = person(); for (const p of [page, far]) { await p.open(`${web}/login`); await until('가입하기', 8000, p); }
  await signIn(page, 'signup', user); await signIn(far, 'login', { email: user.email, password: user.password });
  const cookie = await cookieOf(user), project = { id: crypto.randomUUID(), name: '앱', color: 'blue' }; await must(call(cookie, 'task.createProject', project));
  const here = task('지울 업무', project.id), side = task('옆 업무', project.id); for (const x of [here, side]) await must(call(cookie, 'task.create', x));
  await far.open(`${web}/today`); await until('지울 업무', 8000, far);
  await page.open(`${web}/today`); await until('지울 업무'); await waitFor(async () => { if (!(await page.evaluate('Boolean(window.__TSR_ROUTER__)'))) throw new Error('x'); }); await Bun.sleep(300); await go('/projects/$projectId', { projectId: project.id }); await until('지울 업무'); await go('/tasks/$taskId', { taskId: here.id }); await until('이 태스크 삭제'); await Bun.sleep(1200);
  await page.evaluate('window.seenTexts.length = 0'); return { user, cookie, project, here, side };
}
const press = async (...steps: Plan[]) => { plan = steps; log = []; t0 = performance.now(); await page.press('이 태스크 삭제'); };
const where = async () => String(await page.evaluate('location.pathname')).replace(/[0-9a-f-]{36}/, 'id');
const ended = async (ms = 6000) => { const s = performance.now(); while (performance.now() - s < ms) { const x = await text(); if (!x.includes('로딩 중') && (!x.includes('이 태스크 삭제') || x.includes('문제가'))) break; await Bun.sleep(10); } const at = now(); await Bun.sleep(700); return `${at}ms ${await where()} "${(await text()).slice(0, 38)}"`; };
const errors = async () => (await page.read()).errors.map((e) => e.slice(0, 80));
const live = async (cookie: string, id: string) => (await fetch(`http://localhost:${PODS.b}/trpc/task.byId?input=${encodeURIComponent(JSON.stringify({ id }))}`, { headers: { cookie } })).status === 200 ? '서버에 있음' : '서버에 없음';
const cases: Record<string, () => Promise<void>> = {
  async 'Pod가 커밋 뒤 신호 전에 죽음'() {
    await fresh(); await Bun.write('/tmp/die', '1'); await press(); const end = await ended(); const seen = await until(/^(?!.*지울 업무)/, 5000, far);
    out(`Pod가 커밋 뒤 신호 전에 죽음: ${end} | 다른 기기에서 ${seen < 0 ? '5.7초 뒤에도 남음' : `빠짐(+${seen}ms)`} | ${said()} | 오류 ${await errors()}`); await podA.exited; podA = await startPod(PODS.a); dead = false;
  },
  async '다른 기기가 고침'() {
    const { cookie, here } = await fresh(); await press('before'); await Bun.sleep(80); await must(call(cookie, 'task.update', { id: here.id, patch: { title: '다른 기기가 고친 제목' } })); await Bun.sleep(80); const mid = await text();
    out(`503을 받은 사이 다른 기기가 고침: ${mid.includes('로딩 중') ? '도는 중' : '멈춤'} | ${await ended()} | ${await live(cookie, here.id)} | ${said()} | 오류 ${await errors()}`);
  },
  async '삭제가 동기화로 먼저 옴'() {
    const { cookie, here } = await fresh(); await press('after', 'after'); await Bun.sleep(200); const mid = await text(); const end = await ended(); await page.evaluate('history.back()'); await Bun.sleep(700);
    const seen = (await page.read()).seen.some((x) => x.includes('찾을 수 없어요'));
    out(`답을 두 번 잃고 삭제가 동기화로 먼저 옴: 0.2초에 ${mid.includes('로딩 중') ? '도는 중' : `"${mid.slice(0, 30)}"`} | ${end} | 뒤로 한 번 ${await where()} | 찾을 수 없어요를 ${seen ? '거침' : '안 거침'} | ${await live(cookie, here.id)} | ${said()} | 오류 ${await errors()}`);
  },
  async '뒤로 감'() {
    const { cookie, here } = await fresh(); await press('before'); await Bun.sleep(60); await page.evaluate('history.back()'); await Bun.sleep(1500); const x = await text();
    out(`503을 받은 사이 뒤로 감: ${await where()} 지울 업무 ${x.includes('지울 업무') ? '보임' : '빠짐'} | ${await live(cookie, here.id)} | ${said()} | 오류 ${await errors()}`);
  },
  async '로그아웃'() {
    const { user, here } = await fresh(); await press('before', 'before', 'before'); await go('/settings'); await page.evaluate(`(async () => { const tap = async () => { for (let i = 0; i < 60; i++) { const b = [...document.querySelectorAll('button')].filter((x) => x.innerText.trim() === '로그아웃').at(-1); if (b) { b.click(); return; } await new Promise((r) => setTimeout(r, 10)); } }; await tap(); await new Promise((r) => setTimeout(r, 40)); await tap(); })()`); await Bun.sleep(2500);
    out(`다시 보내는 사이 로그아웃: ${await where()} | ${await live(await cookieOf(user), here.id)} | ${said()} | 오류 ${await errors()}`);
  },
  async '액세스 만료'() {
    const { cookie, here } = await fresh(); await page.deleteCookie('tooday_access', api); await press('pass', 'after');
    out(`액세스가 만료됐고 갱신 뒤의 답을 잃음: ${await ended()} | ${await live(cookie, here.id)} | ${said()} | 오류 ${await errors()}`);
  },
  async '한도 429'() {
    const { cookie, here } = await fresh(); await press('429'); out(`429 한 번: ${await ended(2500)} 오류 문구 ${(await text()).includes('문제가')} | ${await live(cookie, here.id)} | ${said()}`);
  },
  async '이미 다른 기기가 지움'() {
    const { cookie, here } = await fresh(); const tried = page.press('이 태스크 삭제', { rightAfter: `fetch('${api}/trpc/task.delete', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify({ id: here.id }))} }).then((r) => r.status)` }); plan = []; log = []; t0 = performance.now(); await tried;
    out(`다른 기기가 막 지운 업무를 지움: ${await ended()} | ${await live(cookie, here.id)} | ${said()} | 오류 ${await errors()}`);
  },
  async '지우는 업무를 또 고침'() {
    const { cookie, here } = await fresh(); await press('before', 'before'); await go('/today'); await until('옆 업무'); const toggled = await page.evaluate(`(() => { const bs = [...document.querySelectorAll('button')].filter((x) => x.getAttribute('aria-label') === '완료 토글'); const b = bs.find((x) => { let e = x; for (let i = 0; i < 4 && e; i++) { if (e.innerText?.includes('지울 업무')) return !e.innerText.includes('옆 업무'); e = e.parentElement; } return false; }); b?.click(); return Boolean(b); })()`); const at = now(); await Bun.sleep(2500); const x = await text();
    out(`다시 보내는 사이 오늘에서 같은 업무를 완료로(누름 ${toggled}@${at}): ${await where()} 지울 업무 ${x.includes('지울 업무') ? '보임' : '빠짐'} | ${await live(cookie, here.id)} | ${said()} | 오류 ${await errors()}`);
  },
  async '없는 id와 남의 것'() {
    const { cookie, here } = await fresh(); const foe = person(); await must(call('', 'auth.signup', foe)); const other = await cookieOf(foe); const gone = task('x', null); await must(call(cookie, 'task.create', gone)); await must(call(cookie, 'task.delete', { id: gone.id }));
    const read = async (id: string) => { const r = await call(other, 'task.delete', { id }); return `${r.status} ${await r.text()} ${[...r.headers].filter(([k]) => !['date', 'x-request-id'].includes(k)).map(([k, v]) => `${k}=${v}`).join(';')}`; };
    const [a, b, c] = [await read(crypto.randomUUID()), await read(here.id), await read(gone.id)]; out(`없는 id, 살아 있는 남의 것, 지워진 남의 것의 답과 헤더: ${a === b && b === c ? '모두 같음' : `다름\n${a}\n${b}\n${c}`} | ${a.slice(0, 160)}`);
  },
  async '도는 중 또 누름'() {
    const { cookie, here } = await fresh(); await press('before', 'after'); await Bun.sleep(60); await page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.innerText.includes('로딩 중')); for (let i = 0; i < 3; i++) b?.click(); return Boolean(b); })()`);
    out(`도는 중 세 번 더 누름: ${await ended()} | ${await live(cookie, here.id)} | ${said()} | 오류 ${await errors()}`);
  },
  async '답이 멈췄다 돌아옴'() {
    const { cookie, here, side } = await fresh(); await press('hang'); await Bun.sleep(1000); const disabled = await page.evaluate(`[...document.querySelectorAll('button')].find((x) => x.innerText.includes('로딩 중'))?.disabled`);
    const end = await ended(40_000); out(`첫 답만 오지 않음(서버는 지움): 도는 단추 못 누름 ${disabled} | ${end} | ${await live(cookie, here.id)} | ${said()} | 오류 ${await errors()} | ${side.title}`);
  },
  async '멈춘 동안 옆 업무'() {
    const { cookie, side } = await fresh(); await press('hang', 'hang'); await Bun.sleep(300); await go('/tasks/$taskId', { taskId: side.id }); const opened = await until('옆 업무'); await until(/이 태스크 삭제(?!.*로딩 중)/); plan = ['hang', 'pass']; plan.shift(); const s = performance.now(); await page.press('이 태스크 삭제'); await until(/^(?!.*(이 태스크 삭제|찾을 수 없어요))/); const took = Math.round(performance.now() - s); await Bun.sleep(500);
    out(`삭제 하나가 멈춘 동안 옆 업무 열기 ${opened}ms, 지우기 ${took}ms ${await where()} | 옆 업무 ${await live(cookie, side.id)} | ${said()} | 오류 ${await errors()}`);
  },
  async '다른 탭이 다른 계정으로 로그인'() {
    const { cookie, here } = await fresh(); const foe = person(); await must(call('', 'auth.signup', foe)); const foeCookie = await cookieOf(foe); await must(call(foeCookie, 'task.create', task('남의 업무', null)));
    const tab = await chrome.openPage(); await tab.open(`${web}/robots.txt`).catch(() => {}); await page.evaluate('0');
    await press('before', 'before'); await Bun.sleep(40); await signIn(tab, 'login', { email: foe.email, password: foe.password }); await Bun.sleep(4000); const x = await text();
    out(`다시 보내는 사이 다른 탭이 다른 계정으로 로그인: ${await where()} "${x.slice(0, 60)}" 남의 화면 ${x.includes('남의 업무')} | 지울 업무 ${await live(cookie, here.id)} | ${said()} | 오류 ${await errors()}`);
  },
};
for (const [name, run] of Object.entries(cases)) if (!only || only.split(',').some((x) => name.includes(x))) await run().catch((e) => out(`${name}: 스크립트 오류 ${String(e).slice(0, 200)} | ${said()}`));
await chrome.close(); await device.close(); server.kill(); podA.kill(); podB.kill(); process.exit(0);
