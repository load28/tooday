import { join } from 'node:path';
import { startChrome, waitFor, type Page } from '../scripts/chrome.ts';
const repo = join(import.meta.dir, '..');
const [arm = '', webHost = 'localhost', apiHost = 'localhost', what = 'all', levels = '0,1000,2000,2500,3000,4000,6000'] = process.argv.slice(2);
const web = `http://${webHost}:3000`, api = `http://${apiHost}:3002`;
const out = (x: string) => console.log(`## [${arm} ${webHost === apiHost ? '같은 호스트' : '다른 호스트'}] ${x}`);
let holdPreflight = false, armed = 0; let arrivals: string[] = [];
const holds = new Map<string, Promise<void>>();
let log: { n: string; at: number; took: number; status: number }[] = [];
const broken = new Set<string>(); const down = new Set<string>(); const once = new Map<string, 'before' | 'after'>(); let rtt = 0, open = 0, most = 0;
const slow = (ms: number) => Bun.write('/tmp/slow', String(ms));
await slow(0);
const nameOf = (u: URL) => u.pathname.replace('/trpc/', '') + (/"kind":"(\w+)"/.exec(u.searchParams.get('input') ?? '')?.[1] ?? '').replace(/^(.+)$/, '($1)');
Bun.serve({ port: 3002, idleTimeout: 255, async fetch(req) {
  const u = new URL(req.url); const n = nameOf(u); const at = performance.now(); const count = req.method !== 'OPTIONS';
  if (count) { open += 1; most = Math.max(most, open); }
  if (n === 'task.delete' || n === 'task.create') arrivals.push(`${req.method === 'OPTIONS' ? '사전 ' : ''}${n}@${Math.round((performance.now() - armed) / 100) / 10}`);
  const cors = { 'access-control-allow-origin': web, 'access-control-allow-credentials': 'true' };
  let left = false; const leave = () => { if (!left && count) { left = true; open -= 1; } };
  req.signal.addEventListener('abort', leave);
  await Bun.sleep(rtt / 2);
  const cut = count ? (down.has(n) ? 'before' as const : once.get(n)) : undefined; if (cut) once.delete(n);
  if (cut === 'before') { log.push({ n, at, took: 0, status: 503 }); return Response.json({ error: { message: 'x', code: -32603, data: { code: 'SERVICE_UNAVAILABLE', httpStatus: 503 } } }, { status: 503, headers: cors }); }
  const r = await fetch(`http://localhost:3012${u.pathname}${u.search}`, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : await req.arrayBuffer(), redirect: 'manual', signal: req.signal, decompress: false } as RequestInit).catch(() => undefined);
  if (n.startsWith('sync') || u.pathname.includes('events')) { log.push({ n: 'SSE', at, took: 0, status: r?.status ?? 0 }); return r ? new Response(r.body, { status: r.status, headers: r.headers }) : new Response(null, { status: 502, headers: cors }); }
  const body = r ? await r.arrayBuffer() : null;
  if (count || holdPreflight) await holds.get(n); await Bun.sleep(rtt / 2); leave();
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

const watcher = what === 'delete' ? await chrome.openPage() : page;
const pulls = () => log.filter((x) => x.n === 'task.changes').length;
const deletes = () => log.filter((x) => x.n === 'task.delete').map((x) => x.status).join(',');
const tail60 = (x: string) => x.replace(/\s+/g, ' ').slice(-60);
const calm = () => { broken.clear(); down.clear(); once.clear(); holds.clear(); };
async function openDetail(watch = false) {
  calm(); 
  const made = await fresh(); await page.open(`${web}/today`); await until('오늘 업무');
  if (watch) { await watcher.open(`${web}/today`); await until('오늘 업무', 8000, watcher); }
  await Bun.sleep(1000); await go('/tasks/$taskId', { taskId: made.here.id }); await until('이 태스크 삭제'); await Bun.sleep(700);
  log = []; await page.evaluate('window.seenTexts.length = 0'); return made;
}
if (what === 'delete' || what === 'alone') {
  const cases = ['보통', '답을 잃음', '받기 전에 503', '답을 계속 잃음', '503이 계속됨'];
  for (const name of cases) for (let turn = 0; turn < 2; turn++) {
    await openDetail(what === 'delete');
    if (name === '답을 잃음') once.set('task.delete', 'after'); if (name === '받기 전에 503') once.set('task.delete', 'before');
    if (name === '답을 계속 잃음') broken.add('task.delete'); if (name === '503이 계속됨') down.add('task.delete');
    await page.press('이 태스크 삭제'); const first = await until(/일정이 없어요|문제가|찾을 수 없어요/, 6000); await Bun.sleep(2500);
    const r = await page.read(); const asked = pulls(); const there = (await text(watcher)).includes('오늘 업무') ? '남음' : '빠짐'; const sent = deletes(); let second = '';
    if (r.path.includes('/tasks/') && r.text.includes('이 태스크 삭제')) { calm(); await page.press('이 태스크 삭제'); await Bun.sleep(1500); const x = await page.read(); second = ` | 다시 누름: ${x.path} ${tail60(x.text)}`; }
    out(`삭제(${name}): ${first}ms ${r.path.replace(/[0-9a-f-]{36}/, 'id')} "${tail60(r.text)}" | 삭제 ${sent} | 탭 둘의 델타 ${asked}, 다른 탭의 업무 ${there}${second} | 지나간 화면 ${r.seen.map((x) => x.slice(-30)).join(' → ')}`);
  }
}
if (what === 'leave') {
  for (const name of ['받기 전에 503', '503이 계속됨', '답을 잃음']) for (let turn = 0; turn < 2; turn++) {
    await openDetail();
    if (name === '받기 전에 503') once.set('task.delete', 'before'); if (name === '답을 잃음') once.set('task.delete', 'after'); if (name === '503이 계속됨') down.add('task.delete');
    await page.press('이 태스크 삭제'); await Bun.sleep(120); await go('/settings'); const left = await until('로그아웃', 4000); await Bun.sleep(3000);
    const r = await page.read(); const sent = deletes(); calm(); await go('/today'); await Bun.sleep(1200);
    out(`다시 보내는 사이 설정으로 떠남(${name}): ${left}ms, 3초 뒤 ${r.path} | 삭제 ${sent} | 오늘 화면의 업무 ${(await text()).includes('오늘 업무') ? '남음' : '빠짐'}`);
  }
}
if (what.startsWith('stall')) {
  holdPreflight = what.includes('preflight'); const creating = what.includes('create'); const n = creating ? 'task.create' : 'task.delete'; const label = creating ? '만들기' : '이 태스크 삭제';
  await openDetail(); if (creating) { await go('/tasks/new'); await until('새 태스크', 3000); await page.type('title', '만든 업무'); }
  const release = hold(n); armed = performance.now(); arrivals = []; await page.press(label); await Bun.sleep(2000); const begun = (await text()).includes('로딩 중');
  let ended = -1; while (performance.now() - armed < 130_000) { if (!(await text()).includes('로딩 중')) { ended = performance.now() - armed; break; } await Bun.sleep(100); }
  out(`${what}: 2초 뒤 도는 중 ${begun} | ${ended < 0 ? '130초에도 돎' : `${Math.round(ended / 100) / 10}초에 끝남`} "${tail60(await text())}" | 보이는 탭 ${await page.evaluate('document.visibilityState')} | 온 요청 ${arrivals.join(' ')}`); release();
}
out(`화면 오류 ${JSON.stringify((await page.read()).errors.slice(0, 3))}`);
for (const { close } of crowd) await close(); await chrome.close(); server.kill(); bff.kill(); process.exit(0);
