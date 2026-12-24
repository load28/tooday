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
for (let turn = 0; turn < 3; turn++) {
  const { here } = await fresh(); await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(1000);
  await go('/tasks/$taskId', { taskId: here.id }); await until('이 태스크 삭제'); await Bun.sleep(500); await clear();
  await page.press('이 태스크 삭제'); await Bun.sleep(2500); out(`보통 삭제: ${(await shown()).line}`);
}
for (const [name, first] of [['답이 1.5초 늦음', false], ['문서부터 상세, 답이 1.5초 늦음', true]] as const) for (let turn = 0; turn < 2; turn++) {
  const { here } = await fresh(); if (!first) { await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(1000); await go('/tasks/$taskId', { taskId: here.id }); } else await page.open(`${web}/tasks/${here.id}`);
  await until('이 태스크 삭제'); await Bun.sleep(1200); await clear(); const release = hold('task.delete');
  await page.press('이 태스크 삭제'); await Bun.sleep(1500); const during = (await shown()).line; release(); await Bun.sleep(2500); out(`${name}: 기다리는 동안 ${during} → ${(await shown()).line}`);
}
for (const [name, slowProject] of [['뒤로 간 화면이 다 열린 뒤 답', false], ['뒤로 간 화면을 여는 사이 답', true]] as const) for (let turn = 0; turn < 2; turn++) {
  const { projects, here } = await fresh(); await page.open(`${web}/projects/${projects[0]!.id}`); await until('먼 업무'); await Bun.sleep(1000);
  await go('/tasks/$taskId', { taskId: here.id }); await until('이 태스크 삭제'); await page.evaluate('(setTimeout(() => location.reload()), 0)'); await Bun.sleep(1500); await until('이 태스크 삭제'); await Bun.sleep(1000);
  const answered = Promise.withResolvers<void>(); const opened = Promise.withResolvers<void>(); holds.set('task.delete', answered.promise); if (slowProject) holds.set('task.snapshot(project)', opened.promise);
  await clear(); await page.press('이 태스크 삭제'); await Bun.sleep(400); await page.evaluate('(history.back(), 0)'); await Bun.sleep(700); const mid = (await shown()).line; answered.resolve(); await Bun.sleep(700); opened.resolve(); holds.clear(); await Bun.sleep(2000);
  out(`${name}: 뒤로 간 뒤 ${mid} → ${(await shown()).line}`);
}
for (const who of ['이 화면', '다른 기기']) for (let turn = 0; turn < 2; turn++) {
  const { here } = await fresh(); await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(1500); await go('/tasks/$taskId', { taskId: here.id }); await until('이 태스크 삭제'); await Bun.sleep(1500); await clear(); log = [];
  const release = hold('task.delete'); const seenLog = log;
  await page.press('이 태스크 삭제'); await Bun.sleep(600); if (who === '다른 기기') await other('task.delete', { id: here.id }).catch((e) => out(String(e).slice(0, 120)));
  await Bun.sleep(4000); const during = (await shown()).line; const asked = said(); release(); await Bun.sleep(2500); out(`답이 4.6초 늦고 ${who}가 지움: 요청 ${asked} | 기다리는 동안 ${during} → ${(await shown()).line}`);
}
for (let turn = 0; turn < 2; turn++) {
  const { here } = await fresh(); await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(1500); await go('/tasks/$taskId', { taskId: here.id }); await until('이 태스크 삭제'); await Bun.sleep(1500); log = [];
  await other('task.delete', { id: here.id }); await Bun.sleep(3000); out(`누르지 않고 다른 기기가 지움: 요청 ${said()} | ${(await shown()).line}`);
}
for (let turn = 0; turn < 2; turn++) {
  const { here } = await fresh(); await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(1000); await go('/tasks/$taskId', { taskId: here.id }); await until('이 태스크 삭제'); await Bun.sleep(1000);
  once.set('task.delete', 'before'); await page.press('이 태스크 삭제'); await Bun.sleep(1000); const failed = (await shown()).line; await other('task.delete', { id: here.id }); await Bun.sleep(1500); out(`실패한 뒤 다른 기기가 지움: ${failed} → ${(await shown()).line}`);
}
const goHere = async (id: string) => { await go('/tasks/$taskId', { taskId: id }); await until('이 태스크 삭제'); await Bun.sleep(700); };
for (let turn = 0; turn < 2; turn++) {
  const { projects, here } = await fresh(); await page.open(`${web}/projects/${projects[0]!.id}`); await until('먼 업무'); await Bun.sleep(1000); await goHere(here.id);
  await page.press('이 태스크 삭제'); await Bun.sleep(1500); const first = (await shown()).line; await page.evaluate('(history.back(), 0)'); await Bun.sleep(1500); out(`지운 뒤 뒤로 한 번: ${first} → ${(await shown()).line}`);
}
for (let turn = 0; turn < 2; turn++) {
  const { projects, here } = await fresh(); await page.open(`${web}/projects/${projects[0]!.id}`); await until('먼 업무'); await Bun.sleep(1000); await goHere(here.id);
  await page.evaluate('(setTimeout(() => location.reload()), 0)'); await Bun.sleep(1500); await until('이 태스크 삭제'); await Bun.sleep(1000);
  const opened = Promise.withResolvers<void>(); holds.set('task.snapshot(project)', opened.promise); await page.evaluate('(history.back(), 0)'); await Bun.sleep(400); await page.press('이 태스크 삭제'); await Bun.sleep(900); opened.resolve(); holds.clear(); await Bun.sleep(2000);
  out(`뒤로 간 화면을 여는 사이에 지움: ${(await shown()).line}`);
}
{
  const at: string[] = []; const ends: string[] = [];
  for (let turn = 0; turn < 10; turn++) {
    const { here } = await fresh(); await page.open(`${web}/tasks/${here.id}`);
    at.push(String(await page.evaluate(`new Promise((done) => { const id = setInterval(() => { const b = [...document.querySelectorAll('button')].find((x) => x.innerText.trim() === '이 태스크 삭제'); if (!b || !Object.keys(b).some((k) => k.startsWith('__reactProps'))) return; clearInterval(id); const r = window.__TSR_ROUTER__.state; const s = r.status + ':' + (r.resolvedLocation ? 'O' : 'undefined'); b.click(); done(s); }, 0); })`)));
    await Bun.sleep(2000); ends.push((await page.read()).path.slice(0, 7));
  }
  out(`문서가 뜨자마자 지움: 누를 때 ${at.join(' ')} | 끝 ${ends.join(' ')}`);
}
out(`끝`);
await chrome.close(); server.kill(); bff.kill(); process.exit(0);
