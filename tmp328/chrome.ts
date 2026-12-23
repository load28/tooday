import { join } from 'node:path';
import { startChrome, waitFor, type Page } from '../scripts/chrome.ts';
const repo = join(import.meta.dir, '..');
const [arm = '', webHost = 'localhost', apiHost = 'localhost', what = 'all', levels = '0,1000,2000,2500,3000,4000,6000'] = process.argv.slice(2);
const web = `http://${webHost}:3000`, api = `http://${apiHost}:3002`;
const out = (x: string) => console.log(`## [${arm} ${webHost === apiHost ? '같은 호스트' : '다른 호스트'}] ${x}`);
const faults = new Set<string>();
const holds = new Map<string, Promise<void>>();
let log: { n: string; at: number; took: number; status: number }[] = [];
let rtt = 0, open = 0, most = 0;
const slow = (ms: number) => Bun.write('/tmp/slow', String(ms));
await slow(0);
const nameOf = (u: URL) => u.pathname.replace('/trpc/', '') + (/"kind":"(\w+)"/.exec(u.searchParams.get('input') ?? '')?.[1] ?? '').replace(/^(.+)$/, '($1)');
Bun.serve({ port: 3002, idleTimeout: 255, async fetch(req) {
  const u = new URL(req.url); const n = nameOf(u); const at = performance.now(); const count = req.method !== 'OPTIONS';
  if (count) { open += 1; most = Math.max(most, open); }
  const cors = { 'access-control-allow-origin': web, 'access-control-allow-credentials': 'true' };
  let left = false; const leave = () => { if (!left && count) { left = true; open -= 1; } };
  req.signal.addEventListener('abort', leave);
  await Bun.sleep(rtt / 2);
  const r = await fetch(`http://localhost:3012${u.pathname}${u.search}`, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : await req.arrayBuffer(), redirect: 'manual', signal: req.signal, decompress: false } as RequestInit).catch(() => undefined);
  if (n.startsWith('sync') || u.pathname.includes('events')) { log.push({ n: 'SSE', at, took: 0, status: r?.status ?? 0 }); return r ? new Response(r.body, { status: r.status, headers: r.headers }) : new Response(null, { status: 502, headers: cors }); }
  if (count && [...faults].some((x) => n.startsWith(x))) { await Bun.sleep(rtt); leave(); log.push({ n, at, took: 0, status: 503 }); return Response.json({ error: { message: 'x', code: -32603, data: { code: 'SERVICE_UNAVAILABLE', httpStatus: 503 } } }, { status: 503, headers: cors }); }
  const body = r ? await r.arrayBuffer() : null;
  await holds.get(n); await Bun.sleep(rtt / 2); leave();
  if (count) log.push({ n, at, took: Math.round(performance.now() - at), status: r?.status ?? 0 });
  return r ? new Response(body, { status: r.status, headers: r.headers }) : new Response(null, { status: 502, headers: cors });
} });
const bff = Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: join(repo, 'apps/bff'), env: { PATH: process.env.PATH, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3012', BFF_ALLOWED_ORIGINS: web }, stdout: 'ignore', stderr: 'inherit' });
await waitFor(async () => { const r = await fetch('http://localhost:3012/ready'); if (!r.ok) throw new Error('x'); });
const server = Bun.spawn(['node', '.output/server/index.mjs'], { cwd: join(repo, 'apps/web'), env: { PATH: process.env.PATH, PORT: '3000', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3002' }, stdout: 'ignore', stderr: 'ignore' });
await waitFor(async () => { const r = await fetch('http://localhost:3000/login'); if (!r.ok) throw new Error('x'); });
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const redis = new Bun.RedisClient(process.env.REDIS_TEST_URL!);
const page = await chrome.openPage();
const text = async (p: Page = page) => String(await p.evaluate(`(document.body?.innerText ?? '') + ' ' + [...document.querySelectorAll('input,textarea')].map((x) => x.value).join(' ')`).catch(() => '')).replace(/\s+/g, ' ').trim();
const until = async (t: string | RegExp, ms = 8000, p: Page = page) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { const x = await text(p); if (typeof t === 'string' ? x.includes(t) : t.test(x)) return Math.round(performance.now() - t0); await Bun.sleep(15); } return -1; };
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const today = day(0);
let session = { cookie: '' };
const other = async (proc: string, body: object) => { const r = await fetch(`http://localhost:3012/trpc/${proc}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: web, cookie: session.cookie }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${proc} ${r.status} ${await r.text()}`); };
const task = (title: string, date: string, projectId: string | null) => ({ id: crypto.randomUUID(), title, date, projectId, startAt: '09:00', durationMin: 30 });
const go = (to: string, params: object = {}, p: Page = page) => p.evaluate(`(window.__TSR_ROUTER__.navigate({ to: '${to}', params: ${JSON.stringify(params)} }), 0)`);
const hold = (...names: string[]) => { const p = Promise.withResolvers<void>(); for (const n of names) holds.set(n, p.promise); return () => { holds.clear(); p.resolve(); }; };
const said = () => log.map(({ n, status }) => `${n.replace('task.', '')}${status === 200 ? '' : `!${status}`}`).join(' ');
const crowd: { page: Page; close(): Promise<void> }[] = [];
async function fresh() {
  await redis.send('FLUSHALL', []); await slow(0); rtt = 0;
  const user = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' };
  await page.open(`${web}/login`); await until('가입하기');
  await page.evaluate(`fetch('${api}/trpc/auth.signup', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(user)}) }).then((r) => r.status)`);
  const login = await fetch('http://localhost:3012/trpc/auth.login', { method: 'POST', headers: { 'content-type': 'application/json', origin: web }, body: JSON.stringify({ email: user.email, password: user.password }) });
  session = { cookie: login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
  for (const { page: p } of crowd) { await p.open(`${web}/login`); await until('가입하기', 8000, p); await p.evaluate(`fetch('${api}/trpc/auth.login', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify({ email: user.email, password: user.password })}) }).then((r) => r.status)`); }
  const projects = Array.from({ length: 5 }, (_, i) => ({ id: crypto.randomUUID(), name: `앱${i}`, color: 'blue' }));
  for (const p of projects) await other('task.createProject', p);
  const here = task('오늘 업무', today, projects[0]!.id), away = task('먼 업무', day(-40), projects[0]!.id);
  await other('task.create', here); await other('task.create', away);
  return { projects, here, away };
}
if (what === 'all' || what === 'open') {
  for (const ms of [0, 300]) {
    const doc: number[] = [], nav: number[] = []; let asked = '';
    for (let i = 0; i < 3; i++) {
      await fresh(); rtt = ms; const t0 = performance.now(); await page.open(`${web}/today`); await until('오늘 업무'); doc.push(Math.round(performance.now() - t0));
      rtt = 0; await page.open(`${web}/settings`); await until('로그아웃'); await Bun.sleep(600); rtt = ms; log = []; await go('/today'); nav.push(await until('오늘 업무')); asked = said();
    }
    out(`첫 화면, 왕복 +${ms}ms: 문서부터 ${doc.join('/')}ms, 설정에서 오늘로 ${nav.join('/')}ms (요청 ${asked})`);
  }
  for (const stuck of [['task.changes'], ['task.snapshot(project)']]) {
    const times: number[] = []; let after = '';
    for (let i = 0; i < 2; i++) {
      const { projects, here, away } = await fresh(); await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(1200);
      const release = hold(...stuck); most = open; log = [];
      if (stuck[0] === 'task.changes') await other('task.update', { id: here.id, patch: { title: '바뀐 업무' } }); else await go('/projects/$projectId', { projectId: projects[0]!.id });
      await Bun.sleep(400); await go('/tasks/$taskId', { taskId: away.id }); const took = await until('먼 업무', 6000); times.push(took);
      const during = most; release(); const later = await until('먼 업무', 6000); await go('/today'); const caught = await until(stuck[0] === 'task.changes' ? '바뀐 업무' : '오늘 업무', 6000);
      after = `함께 열린 요청 ${during}, 풀린 뒤 ${later}ms, 오늘 화면의 변경 ${caught}ms, 요청 ${said()}`;
    }
    out(`${stuck[0]} 답이 안 오는 동안 업무 상세: ${times.map((x) => (x < 0 ? '6초 안에 안 열림' : `${x}ms`)).join(' / ')} | ${after}`);
  }
  {
    const { away } = await fresh(); await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(1200);
    const release = hold('task.update'); const pressed = await page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === '완료 토글'); if (!b) return '단추 없음'; b.click(); return '누름'; })()`);
    await Bun.sleep(400); await go('/tasks/$taskId', { taskId: away.id }); const took = await until('먼 업무', 6000); release();
    out(`저장(${pressed})의 답이 안 오는 동안 업무 상세: ${took < 0 ? '6초 안에 안 열림' : `${took}ms`}, 풀린 뒤 ${await until('먼 업무', 6000)}ms`);
  }
  for (const n of [2, 3, 4]) {
    const { projects, here, away } = await fresh(); await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(1200);
    const release = hold('task.changes', 'task.snapshot(project)'); most = open; await other('task.update', { id: here.id, patch: { title: '바뀐 업무' } }); await Bun.sleep(300);
    for (const p of projects.slice(0, n)) { await go('/projects/$projectId', { projectId: p.id }); await Bun.sleep(150); }
    await go('/tasks/$taskId', { taskId: away.id }); const took = await until('먼 업무', 6000);
    const during = most; release(); out(`SSE 1 + 델타 1 + 프로젝트 ${n}이 답을 못 받는 동안 업무 상세: ${took < 0 ? '6초 안에 안 열림' : `${took}ms`} (함께 열린 요청 ${during}), 풀린 뒤 ${await until('먼 업무', 6000)}ms`);
  }
}
if (what === 'leave') {
  const press = (label: string) => page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].filter((x) => x.innerText.trim() === '${label}').at(-1); if (!b) return '없음'; b.click(); return '누름'; })()`);
  const bad = async () => JSON.stringify((await page.read()).errors.map((e) => e.slice(0, 80)));
  { await fresh(); log = []; await page.open(`${web}/today`); const t = await until('오늘 업무'); const x = await text(); await Bun.sleep(800); out(`문서로 오늘: ${t}ms, 프로젝트 이름 ${x.includes('앱0')}, 요청 ${said()}, 오류 ${await bad()}`); }
  for (const how of ['로그아웃', '계정 바꾸기']) {
    await fresh(); await page.open(`${web}/settings`); await until('로그아웃'); await Bun.sleep(500); log = []; const release = hold('task.snapshot(range)');
    await go('/today'); await Bun.sleep(300); await go('/settings'); await until('로그아웃'); const first = said(); log = []; await press('로그아웃'); await Bun.sleep(600); const pressed = await press('로그아웃'); const t = await until('가입하기'); const n = said(); 
    if (how === '계정 바꾸기') { const user = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '둘' }; await page.evaluate(`fetch('${api}/trpc/auth.signup', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(user)}) }).then((r) => r.status)`); await go('/today'); await Bun.sleep(300); }
    release(); await Bun.sleep(1500); out(`범위를 받는 중에 ${how}(${pressed}): 로그인 화면 ${t}ms, 누르기 전 ${first || '답 온 것 없음'}, 누른 뒤 ${n}, 풀린 뒤 ${said()}, 화면 ${(await text()).slice(0, 80)}, 오류 ${await bad()}`);
  }
  for (const stuck of ['멈춤', '503', '모두 503']) {
    const { projects, away } = await fresh(); await page.open(`${web}/settings`); await until('로그아웃'); await Bun.sleep(500); log = [];
    const release = stuck === '멈춤' ? hold('task.snapshot(range)') : () => faults.clear(); if (stuck === '503') faults.add('task.snapshot(range)'); if (stuck === '모두 503') faults.add('task.');
    const t: string[] = []; const see = async (name: string, to: string, params: object, want: string | RegExp) => { await go(to, params); const ms = await until(want, 3000); t.push(`${name} ${ms < 0 ? `안 열림(${(await text()).slice(0, 30)})` : `${ms}ms`}`); };
    await go('/today'); await Bun.sleep(400); t.push(`오늘 ${(await text()).includes('Something went wrong') ? '오류' : '기다림'}`);
    await see('목록', '/projects', {}, '앱3'); await see('새 업무', '/tasks/new', {}, '새 태스크'); await see('인사이트', '/insights', {}, /인사이트.*(완료|업무)/); await see('프로젝트 상세', '/projects/$projectId', { projectId: projects[0]!.id }, '먼 업무'); await see('업무 상세', '/tasks/$taskId', { taskId: away.id }, '먼 업무');
    const n = said(); release(); await go('/settings'); await until('로그아웃'); await see('풀린 뒤 오늘', '/today', {}, '오늘 업무'); await see('풀린 뒤 목록', '/projects', {}, '앱3'); out(`오늘의 범위가 ${stuck}: ${t.join(', ')} | 요청 ${n} | 오류 ${await bad()}`);
  }
}
if (what === 'all' || what === 'tabs' || what === 'profiles') {
  const pages = [page];
  for (let i = 1; i < 5; i++) {
    if (what !== 'profiles') { pages.push(await chrome.openPage()); continue; }
    const one = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' }); const p = await one.openPage(); pages.push(p); crowd.push({ page: p, close: one.close });
  }
  for (const ms of levels.split(',').map(Number)) {
    await fresh(); await Promise.all(pages.map((p) => p.open('about:blank').catch(() => {}))); await Bun.sleep(500); await slow(ms); log = []; most = open = 0;
    const t0 = performance.now(); await Promise.all(pages.map((p) => p.evaluate(`(location.href = '${web}/today', 0)`)));
    const got = await Promise.all(pages.map(async (p) => { const took = await until(/오늘 업무|Something went wrong/, 45_000, p); const x = await text(p); return `${x.includes('오늘 업무') ? '열림' : x.includes('Something went wrong') ? '오류' : `그대로(${x.slice(0, 40)})`}@${took < 0 ? '45초+' : Math.round(took / 100) / 10}`; }));
    const drawn = Math.round(performance.now() - t0); await Bun.sleep(ms * 3 + 500);
    const refused = log.filter((x) => x.status === 503).map((x) => `${x.n.replace('task.', '')}@${Math.round((x.at + x.took - t0) / 100) / 10}초`);
    const thrown = await Promise.all(pages.map(async (p) => (await p.read()).errors.map((e) => e.slice(0, 40)))); if (thrown.some((x) => x.length)) out(`탭마다 화면 오류 ${JSON.stringify(thrown)}`);
    let line = `조회 ${ms}ms, ${what === 'profiles' ? '브라우저 다섯' : '탭 다섯'}: ${got.join(' ')} | 모두 ${drawn}ms, 503 ${refused.length} ${refused.join(' ')} | 요청 ${log.length}, 함께 ${most}, 가장 오래 ${Math.max(...log.map((x) => x.took))}ms`;
    const broken = got.flatMap((x, i) => (x.startsWith('오류') ? [i] : []));
    if (broken.length) {
      await slow(0); await Bun.sleep(12_000);
      const p = pages[broken[0]!]!; const idle = (await text(p)).includes('오늘 업무');
      await go('/settings', {}, p).catch(() => {}); await until('로그아웃', 4000, p); await go('/today', {}, p).catch(() => {}); const again = await until('오늘 업무', 6000, p);
      let reload = '';
      if (broken[1] !== undefined) { const q = pages[broken[1]]!; await q.open(`${web}/today`); reload = `, 새로 고침 ${await until('오늘 업무', 6000, q)}ms`; }
      out(`오류였던 화면의 오류 ${JSON.stringify((await p.read()).errors.map((e) => e.slice(0, 40)))}`);
      line += ` | 서버가 빨라지고 12초 가만히: ${idle ? '열림' : '오류 그대로'}, 나갔다 다시 열기 ${again}ms${reload}`;
    }
    const notice = await Promise.all(pages.map((p) => p.evaluate(`document.querySelector('[role=alert]')?.innerText ?? ''`).catch(() => '')));
    out(`${line}${notice.some(Boolean) ? ` | 알림 ${JSON.stringify(notice)}` : ''}`);
  }
}
out(`화면 오류 ${JSON.stringify((await page.read()).errors.slice(0, 3))}`);
for (const { close } of crowd) await close(); await chrome.close(); server.kill(); bff.kill(); process.exit(0);
