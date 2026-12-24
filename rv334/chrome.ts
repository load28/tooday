import { join } from 'node:path';
import { startChrome, waitFor, type Page } from '../scripts/chrome.ts';
const repo = join(import.meta.dir, '..');
const [arm = '', webHost = 'localhost', apiHost = 'localhost', what = 'all', levels = '0,1000,2000,2500,3000,4000,6000'] = process.argv.slice(2);
const web = `http://${webHost}:3000`, api = `http://${apiHost}:3002`;
const out = (x: string) => console.log(`## [${arm} ${webHost === apiHost ? '같은 호스트' : '다른 호스트'}] ${x}`);
const holds = new Map<string, Promise<void>>();
let log: { n: string; at: number; took: number; status: number }[] = [];
const broken = new Set<string>(); const down = new Set<string>(); const once = new Map<string, 'before' | 'after'>(); let rtt = 0, open = 0, most = 0;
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
  const cut = count ? (down.has(n) ? 'before' as const : once.get(n)) : undefined; if (cut) once.delete(n);
  if (cut === 'before') { log.push({ n, at, took: 0, status: 503 }); return Response.json({ error: { message: 'x', code: -32603, data: { code: 'SERVICE_UNAVAILABLE', httpStatus: 503 } } }, { status: 503, headers: cors }); }
  const r = await fetch(`http://localhost:3012${u.pathname}${u.search}`, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : await req.arrayBuffer(), redirect: 'manual', signal: req.signal, decompress: false } as RequestInit).catch(() => undefined);
  if (n.startsWith('sync') || u.pathname.includes('events')) { log.push({ n: 'SSE', at, took: 0, status: r?.status ?? 0 }); return r ? new Response(r.body, { status: r.status, headers: r.headers }) : new Response(null, { status: 502, headers: cors }); }
  const body = r ? await r.arrayBuffer() : null;
  await holds.get(n); await Bun.sleep(rtt / 2); leave();
  if (count) log.push({ n, at, took: Math.round(performance.now() - at), status: r?.status ?? 0 });
  if (cut) { log.push({ n: `${n}`, at, took: 0, status: 502 }); }
  if ((count && broken.has(n)) || cut) return new Response('{}', { status: 502, headers: cors }); return r ? new Response(body, { status: r.status, headers: r.headers }) : new Response(null, { status: 502, headers: cors });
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
if (what === 'save') {
  for (const end of ['성공', '실패']) for (let turn = 0; turn < 2; turn++) {
    const { here, away } = await fresh(); await other('task.create', task('옆 업무', today, null)); await page.open(`${web}/today`); await until('옆 업무'); await Bun.sleep(1200);
    const release = hold('task.update'); if (end === '실패') broken.add('task.update'); else broken.clear();
    await page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === '완료 토글'); b.click(); })()`); await Bun.sleep(300);
    await page.evaluate('window.seenTexts.length = 0');
    await other('task.create', task('다른 기기 업무', today, null)); const remote = await until('다른 기기 업무', 5000);
    await go('/tasks/$taskId', { taskId: away.id }); const opened = await until('먼 업무', 5000);
    await go('/today'); await until('오늘 업무', 5000);
    await go('/tasks/new'); await until('새 태스크', 3000); await page.type('title', '지금 만든 업무').catch(() => {}); await page.press('만들기').catch((e) => out(String(e))); const made = await until(/오늘 업무[^]*지금 만든 업무|지금 만든 업무[^]*오늘 업무/, 5000);
    await Bun.sleep(700); const before = (await page.read()).seen.length; release(); await Bun.sleep(1500); const { seen, errors } = await page.read();
    out(`저장이 멈춘 동안(뒤에 ${end}): 다른 기기의 업무 ${remote}ms, 업무 상세 ${opened}ms, 만들기 ${made}ms | 푼 뒤 화면 바뀜 ${seen.slice(before).map((x) => x.slice(0, 160)).join(' → ')} | 오류 ${errors.length} | ${here.title}`);
  }
}
if (what === 'first') {
  for (const from of ['today', 'project']) for (let turn = 0; turn < 6; turn++) {
    const { here, projects } = await fresh(); await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(1000);
    if (from === 'project') { await go('/projects/$projectId', { projectId: projects[0]!.id }); await until('오늘 업무'); await Bun.sleep(500); }
    await page.evaluate(`(() => { const r = window.__TSR_ROUTER__; window.got = { at: 0, resolved: '', ok: 0 }; const look = () => { const g = window.got; const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('이 태스크 삭제')); if (b && !g.at) { g.at = performance.now(); g.resolved = r.state.resolvedLocation?.pathname === r.state.location.pathname ? '맞음' : '앞 화면'; b.click(); const poll = () => { if (r.state.resolvedLocation?.pathname.startsWith('/tasks/')) g.ok = performance.now() - g.at; else setTimeout(poll, 0); }; poll(); } }; new MutationObserver(look).observe(document, { childList: true, subtree: true }); return 0; })()`);
    await go('/tasks/$taskId', { taskId: here.id }); await Bun.sleep(2500);
    const g = String(await page.evaluate('JSON.stringify(window.got)')); const r = await page.read(); out(`${from}에서 뜨자마자 지우기: ${g} | ${r.path.replace(/[0-9a-f-]{36}/, 'id')} ${r.text.includes('로딩 중') ? '계속 돎' : ''}`);
  }
}
if (what === 'askonce') {
  for (let turn = 0; turn < 2; turn++) {
    const { here, away } = await fresh(); const side = task('옆 업무', today, null); await other('task.create', side); await page.open(`${web}/today`); await until('옆 업무'); await Bun.sleep(1200);
    const release = hold('task.update'); await page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === '완료 토글'); b.click(); })()`); await Bun.sleep(300);
    down.add('task.snapshot(task)'); await go('/tasks/$taskId', { taskId: away.id }); await Bun.sleep(1500); const failed = (await text()).slice(0, 60); const first = log.filter((x) => x.n === 'task.snapshot(task)').length; log = [];
    for (let i = 0; i < 20; i++) { await other('task.update', { id: side.id, patch: { title: `옆 ${i}` } }); await Bun.sleep(150); }
    await Bun.sleep(500); const asked = log.filter((x) => x.n === 'task.snapshot(task)').length; down.clear(); log = [];
    for (let i = 0; i < 3; i++) { await other('task.update', { id: side.id, patch: { title: `옆 살아남 ${i}` } }); await Bun.sleep(400); }
    const healed = log.filter((x) => x.n === 'task.snapshot(task)').map((x) => x.status); const shown = (await text()).slice(0, 60);
    log = []; await go('/today'); const back = await until('옆 살아남 2', 5000); await go('/tasks/$taskId', { taskId: away.id }); const again = await until('먼 업무', 5000); const reopened = log.filter((x) => x.n === 'task.snapshot(task)').map((x) => x.status);
    release(); out(`멈춘 저장 중 실패한 상세 "${failed}" (처음 ${first}): 다른 기기의 변경 20번에 되묻기 ${asked} | 서버가 살아난 뒤 변경 3번에 ${healed} 화면 "${shown}" | 오늘 ${back}ms, 다시 열기 ${again}ms ${reopened} | ${here.title}`);
  }
}
if (what === 'rv') {
  const S = 'task.snapshot(task)'; const nth = () => log.filter((x) => x.n === S).length;
  const toggle = () => page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === '완료 토글'); b.click(); })()`);
  const tally: Record<string, number> = {};
  for (let round = 0; round < 4; round++) {
    await fresh(); const side = task('옆 업무', today, null); await other('task.create', side); const far = Array.from({ length: 10 }, (_, i) => task(`먼 것 ${i}!`, day(-40), null)); for (const t of far) await other('task.create', t);
    await page.open(`${web}/today`); await until('옆 업무'); await Bun.sleep(1200);
    const save = Promise.withResolvers<void>(); holds.set('task.update', save.promise); await toggle(); await Bun.sleep(300);
    for (const [i, t] of far.entries()) {
      const delta = [0, 0, 1, -1, 0, 2, -2, 0, 3, 0][i]!; const a = Promise.withResolvers<void>(), b = Promise.withResolvers<void>(); log = [];
      holds.set(S, a.promise); once.set(S, 'after'); await go('/tasks/$taskId', { taskId: t.id }); await Bun.sleep(150);
      holds.set('task.changes', b.promise); await other('task.update', { id: side.id, patch: { title: `옆 ${round}-${i}` } }); await Bun.sleep(200);
      holds.delete(S); holds.delete('task.changes'); if (delta >= 0) { a.resolve(); if (delta) await Bun.sleep(delta); b.resolve(); } else { b.resolve(); await Bun.sleep(-delta); a.resolve(); }
      await Bun.sleep(500); const x = await text(); const key = `${x.includes(t.title) ? '열림' : x.includes('went wrong') ? '오류' : x.slice(0, 40)} 읽기 ${nth() - 1}`; tally[key] = (tally[key] ?? 0) + 1; await go('/today'); await until('옆 업무', 300); await until(`옆 ${round}-${i}`, 1500);
    }
    save.resolve(); holds.clear();
  }
  out(`실패한 답과 변경의 답을 함께 풂(±3ms) 40번: ${JSON.stringify(tally)}`);
  for (const ms of [0, 300]) {
    const took: number[] = [], asked: number[] = []; let still = '';
    for (let i = 0; i < 3; i++) {
      const { away } = await fresh(); const side = task('옆 업무', today, null); await other('task.create', side); await page.open(`${web}/today`); await until('옆 업무'); await Bun.sleep(1200);
      const release = hold('task.update'); await toggle(); await Bun.sleep(300); down.add(S); await go('/tasks/$taskId', { taskId: away.id }); await until('went wrong', 3000); down.clear(); log = [];
      await other('task.update', { id: side.id, patch: { title: '옆 새것' } }); await Bun.sleep(500); await page.evaluate(`(document.dispatchEvent(new Event('visibilitychange')), window.dispatchEvent(new Event('focus')), window.dispatchEvent(new Event('online')), 0)`); await Bun.sleep(700); still = `${(await text()).slice(0, 25)} 읽기 ${nth()}`;
      await go('/today'); await until('옆 새것', 4000); rtt = ms; log = []; await go('/tasks/$taskId', { taskId: away.id }); took.push(await until('먼 업무', 6000)); await Bun.sleep(ms + 100); asked.push(nth()); rtt = 0; release();
      await other('task.update', { id: away.id, patch: { title: '고친 먼 것' } }); if (await until('고친 먼 것', 4000) < 0) out('다시 연 화면이 변경을 못 받음');
    }
    out(`왕복 +${ms}ms: 살아난 뒤 변경·창 복귀·연결 회복 → ${still}, 다시 열기 ${took.join('/')}ms 읽기 ${asked.join('/')}`);
  }
}
if (what === 'delete') {
  const why = { '보통': '',  '답을 잃음': 'after' as const, '받기 전에 503': 'before' as const, '답을 계속 잃음': 'lost' as const, '503이 계속됨': 'down' as const };
  for (const [name, at] of Object.entries(why) as [string, '' | 'before' | 'after' | 'lost' | 'down'][]) for (let turn = 0; turn < 2; turn++) {
    const { here } = await fresh(); await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(1000);
    await go('/tasks/$taskId', { taskId: here.id }); await until('이 태스크 삭제'); await Bun.sleep(500); broken.clear(); down.clear(); if (at === 'lost') broken.add('task.delete'); else if (at === 'down') down.add('task.delete'); else if (at) once.set('task.delete', at); log = []; await page.evaluate('window.seenTexts.length = 0');
    const t0 = performance.now(); await page.press('이 태스크 삭제'); const first = await until(/일정이 없어요|문제가|찾을 수 없어요/, 6000); await Bun.sleep(2500);
    const r = await page.read(); const again = r.path.includes('/tasks/') && r.text.includes('이 태스크 삭제'); let second = '';
    if (again) { broken.clear(); down.clear(); await page.press('이 태스크 삭제'); await Bun.sleep(1500); const x = await page.read(); second = ` | 다시 누름: ${x.path} ${x.text.replace(/\s+/g, ' ').slice(-60)}`; }
    out(`삭제(${name}): ${first}ms, ${r.path} "${r.text.replace(/\s+/g, ' ').slice(-60)}" | 삭제 요청 ${log.filter((x) => x.n === 'task.delete').map((x) => x.status)}${second} | 지나간 화면 ${r.seen.map((x) => x.slice(-40)).join(' → ')} | ${Math.round(performance.now() - t0)}`);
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
