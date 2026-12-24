import { join } from 'node:path';
import { startChrome, waitFor, type Page } from '../scripts/chrome.ts';
const repo = join(import.meta.dir, '..');
const [arm = '', webHost = 'localhost', apiHost = 'localhost', what = 'all', levels = '0,1000,2000,2500,3000,4000,6000'] = process.argv.slice(2);
const web = `http://${webHost}:3000`, api = `http://${apiHost}:3002`;
const out = (x: string) => console.log(`## [${arm} ${webHost === apiHost ? '같은 호스트' : '다른 호스트'}] ${x}`);
const holds = new Map<string, Promise<void>>();
let log: { n: string; at: number; took: number; status: number }[] = [];
const broken = new Set<string>(); const once = new Map<string, 'before' | 'after'>(); let rtt = 0, open = 0, most = 0;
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
  const cut = count ? once.get(n) : undefined; if (cut) once.delete(n);
  if (cut === 'before') { log.push({ n, at, took: 0, status: 503 }); return Response.json({ error: { message: 'x', code: -32603, data: { code: 'SERVICE_UNAVAILABLE', httpStatus: 503 } } }, { status: 503, headers: cors }); }
  const r = await fetch(`http://localhost:3012${u.pathname}${u.search}`, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : await req.arrayBuffer(), redirect: 'manual', signal: req.signal, decompress: false } as RequestInit).catch(() => undefined);
  if (n.startsWith('sync') || u.pathname.includes('events')) { log.push({ n: 'SSE', at, took: 0, status: r?.status ?? 0 }); return r ? new Response(r.body, { status: r.status, headers: r.headers }) : new Response(null, { status: 502, headers: cors }); }
  const body = r ? await r.arrayBuffer() : null;
  if (count) await holds.get(n); await Bun.sleep(rtt / 2); leave();
  if (count) log.push({ n, at, took: Math.round(performance.now() - at), status: r?.status ?? 0 });
  if (cut) { log.push({ n: `${n}`, at, took: 0, status: 502 }); }
  if (broken.has(n) || cut) return new Response('{}', { status: 502, headers: cors }); return r ? new Response(body, { status: r.status, headers: r.headers }) : new Response(null, { status: 502, headers: cors });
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

const shown = async () => { const r = await page.read(); return { r, line: `${r.path.replace(/[0-9a-f-]{36}/, 'id')} "${r.text.replace(/\s+/g, ' ').slice(-50)}" | 못 찾음을 지남 ${r.seen.some((x) => x.includes('찾을 수 없어요'))} | 오류 ${r.errors.length}` }; };
const clear = () => page.evaluate('window.seenTexts.length = 0');

const watchTitles = () => page.evaluate(`(window.titles = [], (function r() { const v = document.querySelector('input')?.value; if (v !== undefined && v !== window.titles.at(-1)) window.titles.push(v); requestAnimationFrame(r); })(), 0)`);
const spinning = () => page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.innerText.includes('삭제')); return b ? (b.hasAttribute('data-loading') ? '도는 중' : '누를 수 있음') : '단추 없음'; })()`);
const line = async () => `${(await shown()).line} | ${await spinning()}`;
const back = () => page.evaluate('(history.back(), 0)');
const forward = () => page.evaluate('(history.forward(), 0)');
const detail = async (id: string) => { await page.open(`${web}/tasks/${id}`); await until('이 태스크 삭제'); await Bun.sleep(1300); await clear(); };
const typeTitle = (v: string) => page.evaluate(`(() => { const i = document.querySelector('input'); i.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(v)}); i.dispatchEvent(new Event('input', { bubbles: true })); return 0; })()`);
const blur = () => page.evaluate('(document.activeElement.blur(), 0)');
const cases: [string, number, () => Promise<string>][] = [
  ['01 목록에서 눌러 들어가 보통 삭제', 3, async () => { const { here } = await fresh(); await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(800); await page.evaluate(`(document.querySelector('a[href*="${here.id}"]')?.click(), 0)`); if (await until('이 태스크 삭제', 1500) < 0) { await go('/tasks/$taskId', { taskId: here.id }); await until('이 태스크 삭제'); } await Bun.sleep(500); await clear(); await page.press('이 태스크 삭제'); await Bun.sleep(2000); return line(); }],
  ['02 문서부터 상세, 보통 삭제', 3, async () => { const { here } = await fresh(); await detail(here.id); await page.press('이 태스크 삭제'); await Bun.sleep(2000); return line(); }],
  ['03 답을 기다리다 다른 업무 상세로 다 옮긴 뒤 답', 2, async () => { const { here, away } = await fresh(); await detail(here.id); const rel = hold('task.delete'); await page.press('이 태스크 삭제'); await Bun.sleep(300); await go('/tasks/$taskId', { taskId: away.id }); await until('먼 업무'); const mid = await line(); rel(); await Bun.sleep(1500); return `${mid} → ${await text()} ${await line()}`; }],
  ['04 다른 업무 상세를 여는 사이 답', 2, async () => { const { here, away } = await fresh(); await detail(here.id); const d = hold('task.delete'); const opened = Promise.withResolvers<void>(); holds.set('task.snapshot(task)', opened.promise); await page.press('이 태스크 삭제'); await Bun.sleep(300); await go('/tasks/$taskId', { taskId: away.id }); await Bun.sleep(500); const mid = await line(); d(); await Bun.sleep(700); const after = await line(); opened.resolve(); await Bun.sleep(1500); return `${mid} → 답 ${after} → 열림 ${await text()} ${await line()}`; }],
  ['05 뒤로 누르고 답이 온 뒤 다시 앞으로', 2, async () => { const { projects, here } = await fresh(); await page.open(`${web}/projects/${projects[0]!.id}`); await until('먼 업무'); await Bun.sleep(800); await go('/tasks/$taskId', { taskId: here.id }); await until('이 태스크 삭제'); await page.evaluate('(setTimeout(() => location.reload()), 0)'); await Bun.sleep(1500); await until('이 태스크 삭제'); await Bun.sleep(1000); const d = Promise.withResolvers<void>(), o = Promise.withResolvers<void>(); holds.set('task.delete', d.promise); holds.set('task.snapshot(project)', o.promise); await clear(); await page.press('이 태스크 삭제'); await Bun.sleep(300); await back(); await Bun.sleep(400); const mid = await line(); d.resolve(); await Bun.sleep(400); const ans = await line(); await forward(); await Bun.sleep(700); const fwd = await line(); o.resolve(); holds.clear(); await Bun.sleep(2500); return `뒤로 ${mid} → 답 ${ans} → 앞으로 ${fwd} → 끝 ${await line()}`; }],
  ['06 오늘을 여는 사이 뒤로', 2, async () => { const { projects, here } = await fresh(); await page.open(`${web}/projects/${projects[0]!.id}`); await until('먼 업무'); await Bun.sleep(800); await go('/tasks/$taskId', { taskId: here.id }); await until('이 태스크 삭제'); await Bun.sleep(500); const o = Promise.withResolvers<void>(); holds.set('task.snapshot(range)', o.promise); await clear(); await page.press('이 태스크 삭제'); await Bun.sleep(600); const mid = await line(); await back(); await Bun.sleep(700); const b = await line(); o.resolve(); holds.clear(); await Bun.sleep(2000); return `${mid} → 뒤로 ${b} → 끝 ${await line()}`; }],
  ['07 제목을 고치고 곧바로 지움, 오늘이 1.5초 늦게 열림', 2, async () => { const { here } = await fresh(); await detail(here.id); const o = Promise.withResolvers<void>(); holds.set('task.snapshot(range)', o.promise); await watchTitles(); await typeTitle('고친 제목'); await blur(); await page.press('이 태스크 삭제'); await Bun.sleep(1500); const titles = JSON.stringify(await page.evaluate('window.titles')); const mid = await line(); o.resolve(); holds.clear(); await Bun.sleep(1500); return `보인 제목 ${titles} ${mid} → ${await line()}`; }],
  ['08 서버는 지웠는데 답을 잃음(502)', 2, async () => { const { here } = await fresh(); await detail(here.id); once.set('task.delete', 'after'); await page.press('이 태스크 삭제'); await Bun.sleep(3000); return line(); }],
  ['09 503 뒤 다시 누름', 2, async () => { const { here } = await fresh(); await detail(here.id); once.set('task.delete', 'before'); await page.press('이 태스크 삭제'); await Bun.sleep(800); const f = await line(); await page.press('이 태스크 삭제'); await Bun.sleep(2000); return `${f} → ${await line()}`; }],
  ['10 답을 기다리는 동안 다른 탭이 다른 계정으로 바뀜', 2, async () => { const { here } = await fresh(); await detail(here.id); const rel = hold('task.delete'); await page.press('이 태스크 삭제'); await Bun.sleep(300); const u = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '둘' }; await page.evaluate(`fetch('${api}/trpc/auth.signup', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(u)}) }).then((r) => r.status)`); await Bun.sleep(500); const mid = await line(); rel(); await Bun.sleep(3000); const a = await line(); await go('/settings'); await Bun.sleep(1500); return `${mid} → 답 ${a} → 설정으로 ${(await text()).slice(0, 80)} ${await line()}`; }],
  ['11 다 떠났다가 같은 업무로 돌아온 뒤 답', 2, async () => { const { here } = await fresh(); await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(800); await go('/tasks/$taskId', { taskId: here.id }); await until('이 태스크 삭제'); await Bun.sleep(300); await clear(); const rel = hold('task.delete'); await page.press('이 태스크 삭제'); await back(); await Bun.sleep(150); const gone = await line(); await forward(); await Bun.sleep(1200); const mid = await line(); rel(); await Bun.sleep(1500); return `떠남 ${gone} → 돌아옴 ${mid} → ${await line()}`; }],
  ['12 답이 끝내 안 옴(동기화는 옴)', 1, async () => { const { here } = await fresh(); await detail(here.id); const rel = hold('task.delete'); await page.press('이 태스크 삭제'); const t0 = performance.now(); let l = ''; while (performance.now() - t0 < 36_000) { l = String(await spinning()); if (l !== '도는 중' && performance.now() - t0 > 1500) break; await Bun.sleep(100); } const at = Math.round((performance.now() - t0) / 100) / 10; const e = await line(); rel(); return `${at}초에 ${e}`; }],
  ['13 기다리는 동안 뒤로 가기 단추', 1, async () => { const { here } = await fresh(); await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(800); await go('/tasks/$taskId', { taskId: here.id }); await until('이 태스크 삭제'); await Bun.sleep(300); await clear(); const rel = hold('task.delete'); await page.press('이 태스크 삭제'); await Bun.sleep(1200); await page.evaluate(`(document.querySelector('header button, button[aria-label]').click(), 0)`); await Bun.sleep(700); const m = await line(); rel(); await Bun.sleep(1000); return `${m} → ${await line()}`; }],
  ['14 다른 업무의 저장이 답을 못 받는 동안 지움', 1, async () => { const { here, away } = await fresh(); await detail(away.id); const o = Promise.withResolvers<void>(); holds.set('task.update', o.promise); await typeTitle('멈춘 저장'); await blur(); await Bun.sleep(300); await go('/tasks/$taskId', { taskId: here.id }); await until('오늘 업무'); await Bun.sleep(400); await clear(); await page.press('이 태스크 삭제'); const t0 = performance.now(); while (performance.now() - t0 < 6000 && !String((await page.read()).path).includes('today')) await Bun.sleep(50); const at = Math.round(performance.now() - t0); const mid = await line(); o.resolve(); holds.clear(); await Bun.sleep(1500); return `${at}ms ${mid} → 저장의 답 뒤 ${await line()}`; }],
  ['15 행이 빠진 뒤 기다리는 동안 제목을 고침', 1, async () => { const { here } = await fresh(); await detail(here.id); const rel = hold('task.delete'); await page.press('이 태스크 삭제'); await Bun.sleep(1500); await typeTitle('늦은 제목').catch(() => 0); await blur(); await Bun.sleep(500); const m = await line(); rel(); await Bun.sleep(1500); return `${m} → ${await line()}`; }],
  ['16 같은 주소에서 해시만 바뀐 뒤 답', 1, async () => { const { here } = await fresh(); await detail(here.id); const rel = hold('task.delete'); await page.press('이 태스크 삭제'); await Bun.sleep(300); await page.evaluate(`(window.__TSR_ROUTER__.navigate({ to: '/tasks/$taskId', params: { taskId: '${here.id}' }, hash: 'x' }), 0)`); await Bun.sleep(700); const m = await line(); rel(); await Bun.sleep(1500); return `${m} → ${await line()}`; }],
];
const only = process.env.ONLY?.split(',');
for (const [name, turns, run] of cases) for (let turn = 0; turn < turns; turn++) { if (only && !only.includes(name.slice(0, 2))) continue; out(`${name}: ${await run().catch((e) => `못 잼 ${String(e).slice(0, 200)}`)}`); holds.clear(); once.clear(); }
await chrome.close(); server.kill(); bff.kill(); process.exit(0);
