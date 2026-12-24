import { join } from 'node:path';
import { startChrome, waitFor, type Page } from '../scripts/chrome.ts';
const repo = join(import.meta.dir, '..');
const [arm = '', webHost = 'localhost', apiHost = 'localhost', what = 'all', levels = '0,1000,2000,2500,3000,4000,6000'] = process.argv.slice(2);
const web = `http://${webHost}:3000`, api = `http://${apiHost}:3002`;
const out = (x: string) => console.log(`## [${arm} ${webHost === apiHost ? '같은 호스트' : '다른 호스트'}] ${x}`);
const pre = new Map<string, Promise<void>>();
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
  await pre.get(n);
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
const hold = (...names: string[]) => { const p = Promise.withResolvers<void>(); for (const n of names) holds.set(n, p.promise); return () => { holds.clear(); p.resolve(); }; };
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

const press = (label: string, p: Page = page) => p.evaluate(`(() => { const bs = [...document.querySelectorAll('button')].filter((x) => x.innerText.trim().startsWith('${label}')); bs.at(-1)?.click(); return bs.length; })()`);
const at = async (p: Page = page) => String(await p.evaluate('location.pathname')).replace(/[0-9a-f-]{36}/, 'id');
const watch = (p: Page = page) => p.evaluate(`(() => { const t0 = performance.now(); const seen = window.__seen = []; const look = () => { const b = (document.body?.innerText ?? '').replace(/\\s+/g, ' ').trim(); const s = location.pathname.replace(/[0-9a-f-]{36}/, 'id') + ' "' + b.slice(0, 70) + '"' + (b.includes('오늘 업무') ? ' [업무 보임]' : ''); if (seen.at(-1)?.[1] !== s) seen.push([Math.round(performance.now() - t0), s]); requestAnimationFrame(look); }; look(); return 0; })()`);
const seenBy = async (p: Page = page) => JSON.stringify(await p.evaluate('window.__seen').catch(() => '문서가 바뀜'));
const flow: Record<string, string[]> = { 'auth.logout': ['로그아웃', '로그아웃'], 'auth.logoutAll': ['모든 기기에서 로그아웃', '모두 로그아웃'], 'auth.deleteAccount': ['계정 삭제', '계속', 'PW', '영구 삭제'] };
async function leaveBy(proc: string, p: Page = page) {
  for (const label of flow[proc]!) {
    if (label === 'PW') await p.evaluate(`(() => { const i = document.querySelector('input[type=password]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '${secret}'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`); else await press(label, p);
    await Bun.sleep(450);
  }
}
const settings = async (p: Page = page) => { await go('/settings', {}, p); await until('로그아웃', 8000, p); await Bun.sleep(400); };
const back = async (p: Page = page) => { await p.evaluate('(history.back(), 0)'); await Bun.sleep(700); };
const reset = async () => { holds.clear(); down.clear(); broken.clear(); once.clear(); const f = await fresh(); await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(700); return f; };
type Raw = { send(m: string, p?: object): Promise<unknown> }; const raw = page as unknown as Raw;
if (what === 'more') {
  for (const proc of ['auth.logout', 'auth.logoutAll', 'auth.deleteAccount']) for (const way of ['그대로', '뒤로', '프로젝트로']) for (const cpu of [1, 6]) {
    const { projects } = await reset(); await settings(); const release = hold(proc); await leaveBy(proc);
    if (way === '뒤로') await back(); if (way === '프로젝트로') { await go('/projects/$projectId', { projectId: projects[0]!.id }); await Bun.sleep(700); }
    await raw.send('Network.enable'); await raw.send('Network.emulateNetworkConditions', { offline: false, latency: 400, downloadThroughput: 200_000, uploadThroughput: 200_000 }); await raw.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    log = []; await watch(); release(); await Bun.sleep(3500); const seen = await seenBy();
    await raw.send('Emulation.setCPUThrottlingRate', { rate: 1 }); await raw.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    out(`느린 망 400ms, CPU ${cpu}배, ${proc} ${way}: ${seen} | 놓아준 뒤 끝난 요청 ${said()} | 오류 ${JSON.stringify((await page.read()).errors.slice(0, 2))}`);
  }
  for (const [first, second] of [['auth.logout', 'auth.logoutAll'], ['auth.logoutAll', 'auth.logout'], ['auth.logout', 'auth.deleteAccount'], ['auth.logout', 'auth.logout']]) for (const both of [true, false]) {
    await reset(); await settings(); const release = hold(first!); await leaveBy(first!); await back(); await settings(); if (!both) release(); const release2 = both ? hold(first!, second!) : () => {};
    log = []; await watch(); await leaveBy(second!); release(); release2(); await Bun.sleep(1500);
    out(`잇달아 ${first} → ${second} ${both ? '둘 다 붙잡음' : '첫 답이 오는 중'}: ${await seenBy()} | ${said()} | 끝 ${await at()}`);
  }
  for (const proc of ['auth.logout', 'auth.logoutAll', 'auth.deleteAccount']) for (const who of ['다른 기기가 세션을 끊음', '서버는 이미 로그아웃']) {
    const { projects } = await reset(); await settings(); const release = hold(proc); if (who.startsWith('다른')) { down.add(proc); }
    await leaveBy(proc); await back(); if (who.startsWith('다른')) await redis.send('FLUSHALL', []);
    log = []; await watch(); await go('/projects/$projectId', { projectId: projects[0]!.id }); await Bun.sleep(10); release(); await Bun.sleep(1800);
    out(`401과 겹침, ${proc}, ${who}: ${await seenBy()} | ${said()} | 끝 ${await at()}`);
  }
  for (const proc of ['auth.logout', 'auth.logoutAll', 'auth.deleteAccount']) {
    await reset(); await settings(); const save = hold('task.update'); await go('/today'); await until('오늘 업무');
    await page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === '완료 토글'); b.click(); })()`); await Bun.sleep(300); await settings(); await watch(); await leaveBy(proc); await Bun.sleep(1500);
    out(`저장이 멈춘 채 ${proc}: 끝 ${await at()} | ${await seenBy()}`); save();
  }
  {
    const two = await chrome.openPage();
    for (const proc of ['auth.logout', 'auth.logoutAll', 'auth.deleteAccount']) for (const then of ['로그아웃', '로그아웃하고 다른 계정으로 로그인']) {
      await reset(); await two.open(`${web}/today`); await until('오늘 업무', 8000, two); await Bun.sleep(600); await settings(); const release = hold(proc); await leaveBy(proc); await back(); holds.clear();
      const user = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '둘' }; await fetch('http://localhost:3012/trpc/auth.signup', { method: 'POST', headers: { 'content-type': 'application/json', origin: web }, body: JSON.stringify(user) });
      log = []; await watch(); await settings(two); await leaveBy('auth.logout', two); await Bun.sleep(500); const twoAt = await at(two);
      if (then !== '로그아웃') { await two.type('email', user.email); await two.type('password', user.password); await two.press('로그인'); await Bun.sleep(1200); }
      release(); await Bun.sleep(1200); const now = `${await at()} ${(await text()).slice(0, 40)}`; await go('/projects').catch(() => {}); await Bun.sleep(1500);
      out(`두 탭, 첫 탭 ${proc}를 붙잡고 뒤로, 둘째 탭이 ${then}: 첫 탭 ${now}, 프로젝트로 옮기면 ${await at()} "${(await text()).slice(0, 40)}" | 둘째 탭 ${twoAt} → ${await at(two)} "${(await text(two)).slice(0, 40)}" | ${said()}`);
    }
    await two.open('about:blank');
  }
  for (const way of ['그대로', '뒤로']) {
    await reset(); await settings(); const release = hold('auth.logout'); await leaveBy('auth.logout'); if (way === '뒤로') await back(); release(); await until('가입하기'); const user = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '둘' };
    await fetch('http://localhost:3012/trpc/auth.signup', { method: 'POST', headers: { 'content-type': 'application/json', origin: web }, body: JSON.stringify(user) }); await watch();
    await page.type('email', user.email); await page.type('password', user.password); await page.press('로그인'); await Bun.sleep(3000); out(`나간 뒤 다른 계정으로 로그인(${way}): ${await at()} ${await seenBy()}`); await back(); const one = `${await at()} ${(await text()).slice(0, 40)}`; await back(); out(`  뒤로 한 번 ${one}, 두 번 ${await at()} ${(await text()).slice(0, 40)}`);
  }
  for (const way of ['그대로', '뒤로', '프로젝트로']) {
    const { projects } = await reset(); await go('/projects'); await Bun.sleep(500); await settings(); const release = hold('auth.logout'); await leaveBy('auth.logout'); if (way === '뒤로') await back(); if (way === '프로젝트로') { await go('/projects/$projectId', { projectId: projects[0]!.id }); await Bun.sleep(700); }
    release(); await until('가입하기', 3000); const steps: string[] = []; for (const d of ['back', 'back', 'forward', 'forward', 'forward']) { await page.evaluate(`(history.${d}(), 0)`); await Bun.sleep(700); steps.push(`${d === 'back' ? '뒤로' : '앞으로'} ${await at().catch(() => '앱 밖')}${(await text()).includes('오늘 업무') ? ' [업무 보임]' : ''}`); }
    out(`기록(오늘→프로젝트→설정, ${way}): ${steps.join(', ')}`);
  }
}
if (what === 'cold') {
  for (const way of ['그대로', '뒤로', '프로젝트로']) for (const latency of [0, 400]) {
    const { projects } = await reset(); await raw.send('Network.enable'); await raw.send('Network.setCacheDisabled', { cacheDisabled: true }); await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(700); await settings();
    const release = hold('auth.logout'); await leaveBy('auth.logout'); if (way === '뒤로') await back(); if (way === '프로젝트로') { await go('/projects/$projectId', { projectId: projects[0]!.id }); await Bun.sleep(700); }
    await raw.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput: 200_000, uploadThroughput: 200_000 }); await page.evaluate('performance.clearResourceTimings()'); await watch(); release(); await Bun.sleep(3500); const seen = await seenBy();
    const files = await page.evaluate(`JSON.stringify(performance.getEntriesByType('resource').map((x) => x.name.split('/').pop() + '@' + Math.round(x.duration)))`);
    await raw.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); await raw.send('Network.setCacheDisabled', { cacheDisabled: false }); out(`HTTP 캐시 없이, 망 ${latency}ms, ${way}: ${seen} | 받은 파일 ${files}`);
  }
}
if (what === 'frozen') {
  for (const way of ['그대로', '뒤로']) for (let i = 0; i < 2; i++) {
    await reset(); await page.open(`${web}/settings`); await until('로그아웃'); await Bun.sleep(900); if (way === '뒤로') { await go('/projects'); await Bun.sleep(500); await settings(); }
    const release = hold('auth.logout'); await leaveBy('auth.logout'); if (way === '뒤로') await back(); release(); const arrived = await until('가입하기', 3000);
    const steps: string[] = []; const t0 = performance.now(); await page.evaluate('(history.back(), 0)'); for (const ms of [300, 1000, 3000, 7000]) { await Bun.sleep(ms - (performance.now() - t0)); steps.push(`${ms}ms ${await at()}${(await text()).includes('오늘 업무') ? ' [업무 보임]' : ''}`); }
    await page.evaluate('(history.back(), 0)'); await Bun.sleep(700); steps.push(`한 번 더 ${await at()}${(await text()).includes('오늘 업무') ? ' [업무 보임]' : ''}`);
    out(`다른 문서로 열었던 오늘(bfcache 켬), ${way}: 로그인까지 ${arrived}ms, 뒤로 ${steps.join(', ')}`);
  }
}
if (what === 'signout') {
  const press1 = (label: string) => page.evaluate(`(() => { const bs = [...document.querySelectorAll('button')].filter((x) => x.innerText.trim().startsWith('${label}')); bs.at(-1)?.click(); return bs.length; })()`);
  const flows: [string, string[]][] = [['auth.logout', ['로그아웃', '로그아웃']], ['auth.logoutAll', ['모든 기기에서 로그아웃', '모두 로그아웃']], ['auth.deleteAccount', ['계정 삭제', '계속', 'PW', '영구 삭제']]];
  const ways: Record<string, (p: string) => Promise<unknown>> = { '그대로': async () => {}, '뒤로(다 열림)': async () => { await page.evaluate('(history.back(), 0)'); await Bun.sleep(700); }, '뒤로(바로)': () => page.evaluate('(history.back(), 0)'), '프로젝트로': async (id) => { await go('/projects/$projectId', { projectId: id }); await Bun.sleep(700); } };
  for (const [proc, presses] of flows) for (const kind of ['답 옴', '실패', '답을 잃음']) for (const [way, leave] of Object.entries(ways)) {
    if (kind !== '답 옴' && way.startsWith('뒤로(바')) continue;
    const { projects } = await fresh(); await page.open(`${web}/today`); await until('오늘 업무'); await Bun.sleep(500); await go('/settings'); await until('로그아웃'); await Bun.sleep(400);
    for (const label of presses.slice(0, -1)) {
      if (label === 'PW') await page.evaluate(`(() => { const i = document.querySelector('input[type=password]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '${secret}'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`); else await press1(label);
      await Bun.sleep(450);
    }
    const release = hold(proc); if (kind === '실패') down.add(proc); if (kind === '답을 잃음') broken.add(proc); log = [];
    await press1(presses.at(-1)!); await Bun.sleep(250); await leave(projects[0]!.id);
    const before = await page.evaluate('location.pathname');
    await page.evaluate(`(() => { const t0 = performance.now(); const seen = window.__seen = []; const look = () => { const b = document.body.innerText; const s = location.pathname.replace(/[0-9a-f-]{36}/, 'id') + (b.includes('오늘 업무') ? ' 업무 보임' : '') + (document.querySelector('[role=dialog]') ? ' 시트' : '') + (b.includes('실패') || document.querySelector('[role=alert]')?.innerText ? ' 오류' : ''); if (seen.at(-1)?.[1] !== s) seen.push([Math.round(performance.now() - t0), s]); requestAnimationFrame(look); }; look(); return 0; })()`);
    release(); await Bun.sleep(1500);
    const seen = JSON.stringify(await page.evaluate('window.__seen')); const user = await page.evaluate(`fetch('${api}/trpc/auth.getCurrentUser', { credentials: 'include' }).then((r) => r.text()).then((x) => (x.includes('@') ? '있음' : '없음'))`);
    const len = await page.evaluate('history.length'); await page.evaluate('(history.back(), 0)'); await Bun.sleep(600); const back = `${String(await page.evaluate('location.pathname')).replace(/[0-9a-f-]{36}/, 'id')}${(await text()).includes('오늘 업무') ? ' 업무 보임' : ''}`;
    down.clear(); broken.clear();
    out(`${proc} ${kind} ${way}: 답 전 ${String(before).replace(/[0-9a-f-]{36}/, 'id')} → ${seen} | 서버의 사용자 ${user} | 기록 ${len}, 뒤로 ${back} | ${said()} | 오류 ${JSON.stringify((await page.read()).errors.slice(0, 2))}`.slice(0, 700));
  }
}
if (what === 'review' || what === 'frozen2') {
  const owned = (email: string) => ['오늘 업무', '먼 업무', '앱0', '앱1', email];
  const record = (words: string[], p: Page = page) => p.evaluate(`(() => { const W = ${JSON.stringify(words)}; const t0 = performance.now(); const seen = window.__rec = []; const look = () => { const b = (document.body?.innerText ?? ''); const s = location.pathname.replace(/[0-9a-f-]{36}/, 'id') + ' {' + W.filter((w) => b.includes(w)).map((w) => w.includes('@') ? '메일' : w).join(',') + '} ' + b.replace(/\\s+/g, ' ').trim().slice(0, 24) + (document.querySelector('[role=alert]')?.innerText ? ' 오류:' + document.querySelector('[role=alert]').innerText.slice(0, 30) : ''); if (seen.at(-1)?.[1] !== s) seen.push([Math.round(performance.now() - t0), s]); requestAnimationFrame(look); }; look(); return 0; })()`);
  const rec = async (p: Page = page) => JSON.stringify(await p.evaluate('window.__rec').catch(() => '문서가 바뀜') ?? '문서가 바뀜');
  const signupB = async () => { const user = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '둘' }; await fetch('http://localhost:3012/trpc/auth.signup', { method: 'POST', headers: { 'content-type': 'application/json', origin: web }, body: JSON.stringify(user) }); return user; };
  const all = ['auth.logout', 'auth.logoutAll', 'auth.deleteAccount'];
  const seenWork = async () => { const t = await text(); return ['오늘 업무', '먼 업무', '앱0'].some((w) => t.includes(w)) ? ' [앞 사용자 업무]' : ''; };
  if (what === 'frozen2') {
    const backs = async () => { const steps: string[] = []; for (let i = 1; i <= 4; i++) { await page.evaluate('(history.back(), 0)').catch(() => {}); await Bun.sleep(1200); steps.push(`${i}: ${await at().catch(() => '앱 밖')}${await seenWork()}`); } return steps.join(', '); };
    for (const proc of ['auth.logout', 'auth.logoutAll']) for (let turn = 0; turn < 2; turn++) {
      const go1 = async (name: string, setup: () => Promise<void>, leave: () => Promise<unknown>) => {
        await reset(); await setup(); const release = hold(proc); await leaveBy(proc); await leave(); release(); const ms = await until('가입하기', 2500);
        const here = `${await at()}${await seenWork()}`; out(`얼린 문서 ${proc} ${name}: 로그인 ${ms}ms, 자리 ${here}, 뒤로 ${await backs()}`);
      };
      const openSettings = async () => { await page.open(`${web}/settings`); await until('로그아웃'); await Bun.sleep(900); };
      await go1('오늘(문서1)→설정(문서2), 그대로', openSettings, async () => {});
      await go1('오늘(문서1)→설정(문서2), 프로젝트로 떠남', openSettings, async () => { await go('/projects'); await Bun.sleep(700); });
      await go1('오늘(문서1)→오늘(문서2)→설정, 뒤로 떠남', async () => { await page.open(`${web}/today?x=1`); await until('오늘 업무'); await Bun.sleep(700); await settings(); }, () => back());
      await go1('오늘(문서1)→오늘(문서2)→설정, 그대로', async () => { await page.open(`${web}/today?x=1`); await until('오늘 업무'); await Bun.sleep(700); await settings(); }, async () => {});
      await go1('오늘(문서1)→설정(문서2), 답 전에 뒤로(문서1로)', openSettings, async () => { await page.evaluate('(history.back(), 0)').catch(() => {}); await Bun.sleep(900); });
    }
    await reset(); await page.open(`${web}/settings`); await until('로그아웃'); await Bun.sleep(900); await redis.send('FLUSHALL', []); await go('/projects'); await until('가입하기', 4000);
    out(`얼린 문서, 세션이 끊긴 길(401), 오늘(문서1)→설정(문서2)→프로젝트: 자리 ${await at()}, 뒤로 ${await backs()}`);
  } else {
    for (const locks of ['잠금 있음', '잠금 없음']) {
      if (locks === '잠금 없음') await raw.send('Page.addScriptToEvaluateOnNewDocument', { source: "Object.defineProperty(Navigator.prototype, 'locks', { configurable: true, get: () => undefined });" });
      for (const proc of all) {
        await reset(); await settings(); const release = hold(proc); await leaveBy(proc); await back(); await redis.send('FLUSHALL', []); await go('/projects'); const lost = await until('가입하기', 4000);
        const b = await signupB(); await page.type('email', b.email); await page.type('password', b.password); await page.press('로그인'); const came = await until(/할 일 0개/, 5000);
        await record([b.email]); log = []; release(); await Bun.sleep(3000); const one = await rec(); await go('/settings'); const mine = await until(b.email, 4000);
        out(`${locks}, ${proc}를 붙잡음 → 401로 로그인 화면(${lost}ms) → 같은 탭에서 새 계정 로그인(${came}ms) → 늦은 답: ${one} | 설정에 새 계정 ${mine}ms ${await at()} | ${said()}`);
      }
      for (const proc of all) {
        await reset(); await settings(); const release = hold(proc); await leaveBy(proc); await back(); const b = await signupB();
        await page.evaluate(`fetch('${api}/trpc/auth.login', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify({ email: b.email, password: b.password })}) }).then((r) => r.status)`);
        await record([b.email, '오늘 업무']); release(); await Bun.sleep(1500); const one = await rec(); const where = await at();
        out(`${locks}, ${proc}를 붙잡음 → 다른 곳에서 쿠키가 새 계정으로 바뀜 → 늦은 답: ${one} | 끝 ${where} "${(await text()).slice(0, 30)}"`);
      }
    }
    const two = await chrome.openPage();
    for (const [first, second] of [['auth.logout', 'auth.logout'], ['auth.logoutAll', 'auth.logout'], ['auth.logout', 'auth.logoutAll']] as const) for (const stay of ['설정에 그대로', '뒤로 떠남']) {
      await reset(); await two.open(`${web}/today`); await until('오늘 업무', 8000, two); await Bun.sleep(500); await settings(); await settings(two); const release = hold(first); await leaveBy(first); if (stay === '뒤로 떠남') await back(); holds.clear();
      await record(['오늘 업무']); await leaveBy(second, two); release(); const t0 = performance.now(); await Bun.sleep(800); const soon = await rec(); const twoAt = await at(two);
      const later = await until('가입하기', 75_000); out(`두 탭 잇달아 ${first}(탭1, ${stay}) → ${second}(탭2 ${twoAt}): 탭1 ${soon} | 손대지 않고 로그인 화면까지 ${later < 0 ? '75초 안에 안 감' : `${Math.round(performance.now() - t0)}ms`}`);
    }
    await two.open('about:blank');
    for (const proc of all) {
      await reset(); await settings(); await raw.send('Network.enable'); await raw.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); await record(['오늘 업무', '@tooday.app']); await leaveBy(proc); await Bun.sleep(1500); const off = await rec();
      await raw.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); await Bun.sleep(300); await press(flow[proc]!.at(-1)!); const again = await until('가입하기', 4000); out(`망이 끊긴 채 ${proc}: ${off} | 다시 붙고 한 번 더: 로그인 ${again}ms ${await at()}`);
    }
  }
}
if (what === 'round2') {
  const all = ['auth.logout', 'auth.logoutAll', 'auth.deleteAccount'];
  const rec2 = (words: string[]) => page.evaluate(`(() => { const W = ${JSON.stringify(words)}; const t0 = performance.now(); const seen = window.__rec = []; const look = () => { const b = document.body?.innerText ?? ''; const s = location.pathname.replace(/[0-9a-f-]{36}/, 'id') + ' {' + W.filter((w) => b.includes(w)).join(',') + '} ' + (b.includes('이메일과 비밀번호를 입력') ? '로그인 화면' : b.includes('찾을 수 없') ? '찾을 수 없음' : b.includes('할 일 0개') ? '빈 오늘' : '') + ([...document.querySelectorAll('[role=alert]')].map((x) => x.innerText).filter(Boolean).map((x) => ' 오류:' + x.slice(0, 24)).join('')); if (seen.at(-1)?.[1] !== s) seen.push([Math.round(performance.now() - t0), s]); requestAnimationFrame(look); }; look(); return 0; })()`);
  const got = async () => JSON.stringify(await page.evaluate('window.__rec'));
  for (const proc of all) for (const way of ['뒤로', '프로젝트로', '인사이트로', '새 업무로']) {
    const { projects } = await reset(); await settings(); const release = hold(proc); await leaveBy(proc); await back();
    if (way === '프로젝트로') await go('/projects/$projectId', { projectId: projects[0]!.id }); if (way === '인사이트로') await go('/insights'); if (way === '새 업무로') await go('/tasks/new'); await Bun.sleep(700);
    log = []; await rec2(['오늘 업무', '먼 업무', '앱0', '앱1', '@tooday.app']); const t0 = performance.now(); release(); await Bun.sleep(1500);
    out(`비운 뒤 ${proc} ${way}: ${await got()} | 답을 놓은 뒤 시작한 요청 ${log.filter((x) => x.at > t0 && x.n !== proc).map((x) => x.n).join(' ') || '없음'} | 오류 ${JSON.stringify((await page.read()).errors.slice(0, 2))}`);
  }
  for (const proc of all) {
    await reset(); await settings(); await raw.send('Network.enable'); await raw.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); await rec2(['@tooday.app']); await leaveBy(proc); await Bun.sleep(1200); const off = await got();
    await raw.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); await Bun.sleep(300); await press(flow[proc]!.at(-1)!); out(`망이 끊긴 채 ${proc}: ${off} | 다시 붙고 한 번 더: 로그인 ${await until('가입하기', 4000)}ms ${await at()}`);
  }
  const two = await chrome.openPage();
  for (const held of [true, false]) for (const stay of ['설정에 그대로', '뒤로 떠남']) for (let i = 0; i < 3; i++) {
    await reset(); await two.open(`${web}/today`); await until('오늘 업무', 8000, two); await Bun.sleep(500); await settings(); await settings(two); for (const l of flow['auth.logout']!.slice(0, 1)) { await press(l, two); await Bun.sleep(450); }
    const release = held ? hold('auth.logout') : () => {}; if (!held) rtt = 300; await press('로그아웃'); await Bun.sleep(450); await press('로그아웃'); await Bun.sleep(held ? 400 : 60); if (stay === '뒤로 떠남') await page.evaluate('(history.back(), 0)'); await Bun.sleep(50);
    holds.clear(); const t0 = performance.now(); await press('로그아웃', two); const a = await until('가입하기', 40_000); const total = Math.round(performance.now() - t0); release(); rtt = 0;
    out(`두 탭 잇달아(${held ? '첫 답을 붙잡음' : '왕복 300ms'}, 탭1 ${stay}) ${i + 1}: 탭2가 누른 때부터 탭1이 로그인 화면까지 ${a < 0 ? '40초 안에 안 감' : `${total}ms`}, 탭2 ${await at(two)}`);
  }
}
if (what === 'create' || what === 'delete') {
  const click = (label: string) => page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.innerText.trim() === '${label}' || x.getAttribute('aria-label') === '${label}'); if (!b || b.disabled) return '없음'; b.click(); return '누름'; })()`);
  const save = what === 'create' ? 'task.create' : 'task.delete'; let bad = 0, all = 0;
  for (const [proc, gaps] of [['auth.logout', [-60, -25, -12, 0, 12, 40]], ['auth.logoutAll', [-60, -25, -12, 0, 12, 40]], ['auth.deleteAccount', [-110, -60, 0]]] as const) for (const gap of gaps) {
    const { here } = await reset(); await settings(); const go1 = Promise.withResolvers<void>(); pre.set(proc, go1.promise); await leaveBy(proc);
    if (what === 'create') { await go('/tasks/new'); await until('새 태스크'); await page.type('title', '새로 만든 것'); await Bun.sleep(150); } else { await go('/tasks/$taskId', { taskId: here.id }); await Bun.sleep(700); }
    const release = hold(save); const pressed = await click(what === 'create' ? '만들기' : '이 태스크 삭제'); await Bun.sleep(400);
    log = []; await watch(); const first = gap < 0 ? () => { pre.clear(); go1.resolve(); } : release, second = gap < 0 ? release : () => { pre.clear(); go1.resolve(); };
    first(); await Bun.sleep(Math.abs(gap)); second(); await Bun.sleep(1800); all += 1; const end = await at(); if (end !== '/login') bad += 1;
    const paths = (JSON.parse(await seenBy()) as [number, string][]).map(([ms, x]) => `${ms} ${x.split(' ')[0]}`).filter((x, i, xs) => x.split(' ')[1] !== xs[i - 1]?.split(' ')[1]);
    out(`${save} 답이 ${proc}보다 ${gap}ms(음수는 나가기 먼저), 단추 ${pressed}: ${paths.join(' → ')} | 끝 ${end} | ${said()} | 오류 ${JSON.stringify((await page.read()).errors.slice(0, 2))}`);
  }
  out(`${save}: ${all}개 가운데 로그인 화면으로 끝나지 않은 것 ${bad}개`);
}
out(`화면 오류 ${JSON.stringify((await page.read()).errors.slice(0, 3))}`);
await chrome.close(); server.kill(); bff.kill(); process.exit(0);
