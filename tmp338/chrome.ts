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
let session = { cookie: '' }; let secret = '';
const other = async (proc: string, body: object) => { const r = await fetch(`http://localhost:3012/trpc/${proc}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: web, cookie: session.cookie }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${proc} ${r.status} ${await r.text()}`); };
const task = (title: string, date: string, projectId: string | null) => ({ id: crypto.randomUUID(), title, date, projectId, startAt: '09:00', durationMin: 30 });
const go = (to: string, params: object = {}, p: Page = page) => p.evaluate(`(window.__TSR_ROUTER__.navigate({ to: '${to}', params: ${JSON.stringify(params)} }), 0)`);
const hold = (...names: string[]) => { const p = Promise.withResolvers<void>(); for (const n of names) holds.set(n, p.promise); return () => { for (const n of names) if (holds.get(n) === p.promise) holds.delete(n); p.resolve(); }; };
const said = () => log.map(({ n, status }) => `${n.replace('task.', '')}${status === 200 ? '' : `!${status}`}`).join(' ');
const crowd: { page: Page; close(): Promise<void> }[] = [];
async function fresh() {
  await redis.send('FLUSHALL', []); await slow(0); rtt = 0;
  const user = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' };
  secret = user.password; await page.open(`${web}/login`); await until('가입하기');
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
const type = (v: string) => page.evaluate(`(() => { const i = document.querySelector('form input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '${v}'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const press = () => page.evaluate(`(() => { document.querySelector('form button[type=submit]')?.click(); return 0; })()`);
const send = (page as unknown as { send(m: string, p: object): Promise<unknown> }).send;
const enter = async () => { await page.evaluate("(document.querySelector('form input')?.focus(), 0)"); for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) }); };
const click = (label: string) => page.evaluate(`(() => { const bs = [...document.querySelectorAll('button')].filter((x) => x.innerText.trim().startsWith('${label}')); bs.at(-1)?.click(); return bs.length; })()`);
const pressDelete = () => page.evaluate(`(() => { [...document.querySelectorAll('button')].find((x) => x.innerText.includes('이 태스크 삭제'))?.click(); return 0; })()`);
const FORM = `(() => { const b = document.querySelector('form button[type=submit]') ?? [...document.querySelectorAll('button')].find((x) => /태스크 삭제/.test(x.innerText)); return b ? (b.hasAttribute('data-loading') ? '도는 버튼' : b.disabled ? '꺼진 버튼' : '누를 수 있는 버튼') + ' "' + (document.querySelector('form input')?.value ?? '') + '"' : '폼 없음'; })()`;
const form = async () => String(await page.evaluate(FORM));
const back = () => page.evaluate('(history.back(), 0)'); const forward = () => page.evaluate('(history.forward(), 0)');
const where = async () => String(await page.evaluate('location.pathname')).replace(/[0-9a-f-]{36}/, 'id');
const state = async () => `${await where()} ${await form()} "${(await text()).slice(0, 40)}"`;
const project = 'task.snapshot(project)', range = 'task.snapshot(range)';
const watch = () => page.evaluate(`(() => { const t0 = performance.now(); const seen = window.__seen = []; const look = () => { const s = location.pathname.replace(/[0-9a-f-]{36}/, 'id') + ' ' + ${FORM}; if (seen.at(-1)?.[1] !== s) seen.push([Math.round(performance.now() - t0), s]); requestAnimationFrame(look); }; look(); return 0; })()`);
const seen = async () => JSON.stringify(await page.evaluate('window.__seen'));
let ids = { project: '', task: '' };
const prepare = async (path: string) => { broken.clear(); down.clear(); once.clear(); holds.clear(); const { projects, away } = await fresh(); ids = { project: projects[0]!.id, task: away.id }; await page.open(`${web}/projects/${projects[0]!.id}`); await until('먼 업무'); await Bun.sleep(700); await page.evaluate(`(window.__TSR_ROUTER__.history.push('${path.replace('ID', away.id)}'), 0)`); await until(path === '/tasks/new' ? '만들기' : '이 태스크 삭제'); await Bun.sleep(300); await page.evaluate('(setTimeout(() => location.reload(), 0), 0)'); await Bun.sleep(1200); await until(path === '/tasks/new' ? '만들기' : '이 태스크 삭제'); await Bun.sleep(400); log = []; };
const count = (n: string) => log.filter((x) => x.n === n && x.took > 0).length;
type Way = (rel: () => void) => Promise<string>;
const makes: Record<string, Way> = {
  '그대로, 화면마다 기록': async (rel) => { await watch(); rel(); await Bun.sleep(900); const a = await seen(); await back(); await Bun.sleep(700); return `${a} | 오늘에서 뒤로 ${await state()} 프로젝트칸 ${(await text()).includes('앱1') ? '남음' : '빔'}`; },
  '오늘이 열리는 동안 뒤로, 화면마다 기록': async (rel) => { const open = hold(range); rel(); await Bun.sleep(500); await watch(); await back(); await Bun.sleep(700); const a = await seen(); const p = (await text()).includes('앱1') ? '남음' : '빔'; await press(); await enter(); await Bun.sleep(300); open(); return `${a} 프로젝트칸 ${p}`; },
  '떠난 화면이 503': async (rel) => { const open = hold(project); down.add(project); await back(); await Bun.sleep(200); rel(); await Bun.sleep(300); const mid = await form(); open(); await Bun.sleep(3000); const at = await state(); down.clear(); await forward(); await Bun.sleep(700); return `${mid} → ${at} → 앞으로 ${await state()}`; },
  '여러 곳으로 잇달아': async (rel) => { const open = hold(project); await back(); await Bun.sleep(100); await go('/settings'); await Bun.sleep(60); await go('/projects/$projectId', { projectId: ids.project }); await Bun.sleep(60); rel(); await go('/insights'); await Bun.sleep(900); const at = await state(); open(); return at; },
  '여러 곳 거쳐 새 업무로 되돌아옴': async (rel) => { const open = hold(project); await back(); await Bun.sleep(150); rel(); await Bun.sleep(150); await press(); await enter(); await go('/tasks/new'); await Bun.sleep(900); const at = await state(); open(); return at; },
  '답을 잃어 다시 보내는 중 떠나는 사이 또 누름, 되돌아옴': async (rel) => { const open = hold(project); once.set('task.create', 'after'); await back(); await Bun.sleep(100); rel(); await Bun.sleep(100); await press(); await enter(); await Bun.sleep(700); const mid = await form(); await press(); await enter(); await forward(); await Bun.sleep(900); const at = await state(); open(); return `${mid} → ${at}`; },
  '답을 계속 잃고 떠나는 중, 되돌아와 다시 누름': async (rel) => { const open = hold(project); broken.add('task.create'); await back(); await Bun.sleep(100); rel(); await Bun.sleep(1800); const mid = await form(); await forward(); await Bun.sleep(500); const kept = await state(); broken.clear(); await press(); await Bun.sleep(900); const at = await state(); open(); return `${mid} → ${kept} → 다시 누름 ${at}`; },
  '답 전에 로그아웃': async (rel) => { await go('/settings'); await Bun.sleep(700); await click('로그아웃'); await Bun.sleep(450); const out = hold('auth.logout'); await click('로그아웃'); await Bun.sleep(100); out(); await Bun.sleep(20); rel(); await Bun.sleep(1200); return state(); },
  '떠나는 중 세션을 잃음': async (rel) => { const open = hold(project); await back(); await Bun.sleep(150); await other('auth.logoutAll', {}).catch((e) => out(String(e).slice(0, 80))); for (const n of await page.cookieNames(api)) await page.deleteCookie(n, api); rel(); await Bun.sleep(300); const mid = await form(); open(); await go('/today'); await Bun.sleep(1500); return `${mid} → ${await state()}`; },
};
const removes: Record<string, Way> = {
  '지우기, 답을 잃어 다시 보내는 중 뒤로(다 열림)': async (rel) => { once.set('task.delete', 'after'); rel(); await Bun.sleep(80); await back(); await Bun.sleep(1200); return state(); },
  '지우기, 다시 보내는 중 뒤로(열리는 사이 성공)': async (rel) => { once.set('task.delete', 'after'); const open = hold(project); rel(); await Bun.sleep(80); await back(); await Bun.sleep(900); const mid = await form(); open(); await Bun.sleep(600); return `${mid} → ${await state()}`; },
  '지우기, 다시 보내는 중 나갔다 되돌아옴(열리기 전)': async (rel) => { once.set('task.delete', 'after'); const open = hold(project); rel(); await Bun.sleep(80); await back(); await Bun.sleep(900); await forward(); await Bun.sleep(900); const at = await state(); open(); return at; },
  '지우기, 나갔다 다 열린 뒤 되돌아옴(답 나중)': async (rel) => { await back(); await Bun.sleep(600); await forward(); await Bun.sleep(600); const mid = await state(); rel(); await Bun.sleep(800); return `${mid} → ${await state()}`; },
  '지우기, 답을 계속 잃음, 떠나는 사이 실패, 되돌아옴': async (rel) => { broken.add('task.delete'); const open = hold(project); rel(); await back(); await Bun.sleep(1800); const mid = await form(); broken.clear(); await forward(); await Bun.sleep(900); const at = await state(); open(); return `${mid} → ${at}`; },
};
const stall: Way = async (rel) => { const open = hold(project); await back(); await Bun.sleep(150); rel(); const t0 = performance.now(); let last = ''; const marks: string[] = []; while (performance.now() - t0 < 75_000) { const now = `${await where()} ${await form()} ${(await text()).slice(0, 25)}`; if (now !== last) { marks.push(`${Math.round((performance.now() - t0) / 100) / 10}초 ${now}`); last = now; } if (marks.length > 2) break; await Bun.sleep(100); } open(); return marks.join(' → '); };
const only = process.env.ONLY ?? 'all';
const list: [string, Way][] = only === 'stall' ? [['다음 화면의 읽기가 답하지 않음', stall]] : Object.entries(makes);
for (const [name, act] of list) for (let i = 0; i < (only === 'stall' ? 1 : 2); i++) {
  await prepare('/tasks/new'); const rel = hold('task.create'); await type('새로 만든 것');
  if (name.includes('기록')) { await click('프로젝트'); await Bun.sleep(400); await click('앱1'); await Bun.sleep(500); }
  await press(); await Bun.sleep(250); const note = await act(rel).catch((e) => String(e)); await Bun.sleep(1000); const end = await state();
  const sent = count('task.create'); const r = await fetch(`http://localhost:3012/trpc/task.snapshot?input=${encodeURIComponent(JSON.stringify({ kind: 'range', from: today, to: today }))}`, { headers: { cookie: session.cookie } }); const rows = (await r.text()).split('새로 만든 것').length - 1;
  out(`${name}: ${note} | 끝 ${end} | 보낸 만들기 ${sent}, 서버의 새 업무 ${r.ok ? rows : r.status}`);
}
if (only === 'all') for (const [name, act] of Object.entries(removes)) for (let i = 0; i < 2; i++) {
  await prepare('/tasks/ID'); const rel = hold('task.delete'); await pressDelete(); await Bun.sleep(250); const note = await act(rel).catch((e) => String(e)); await Bun.sleep(1000);
  out(`${name}: ${note} | 끝 ${await state()} | 보낸 삭제 ${count('task.delete')}`);
}
out(`화면 오류 ${JSON.stringify((await page.read()).errors.slice(0, 3))}`);
await chrome.close(); server.kill(); bff.kill(); process.exit(0);
