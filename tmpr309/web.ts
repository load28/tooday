import { join } from 'node:path';
import { type Page, startChrome, waitFor } from './chrome.ts';
const repo = join(import.meta.dir, '..');
const arm = process.argv[2] ?? ''; const part = process.argv[3] ?? '';
const REPS = Number(process.argv[4] ?? 3);
const web = 'http://app.tooday.test:3000', api = 'http://api.tooday.test:3002';
const out = (x: string) => console.log(`## [${arm}/${part}] ${x}`);
type Hold = (aborted: () => boolean) => Promise<unknown>;
const bodyLate = new Map<string, number[]>();
const hold = new Map<string, Hold[]>(); const onArrive = new Map<string, () => void>();
const holdNext = (n: string, ...hs: (number | Hold)[]) => hold.set(n, hs.map((h) => (typeof h === 'number' ? () => Bun.sleep(h) : h)));
let log: string[] = []; let t0 = performance.now();
const at = () => Math.round(performance.now() - t0);
Bun.serve({ port: 3002, idleTimeout: 255, async fetch(req) {
  const u = new URL(req.url); const n = u.pathname.replace('/trpc/', '');
  const watched = n.startsWith('auth.') && req.method === 'POST';
  if (watched) onArrive.get(n)?.();
  const r = await fetch(`http://localhost:3012${u.pathname}${u.search}`, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : await req.arrayBuffer(), redirect: 'manual', decompress: false } as RequestInit).catch(() => undefined);
  if (!r) return new Response(null, { status: 502 });
  if (u.pathname.includes('events')) return new Response(r.body, { status: r.status, headers: r.headers });
  const body = await r.arrayBuffer();
  if (watched) {
    log.push(`${n.slice(5)}:${r.status}@${at()}`);
    const h = hold.get(n)?.shift();
    if (h) { await h(() => req.signal.aborted); log.push(`${n.slice(5)} 답@${at()}${req.signal.aborted ? '(끊김)' : ''}`); }
  }
  const lateBody = watched ? bodyLate.get(n)?.shift() : undefined;
  if (lateBody) { const h = new Headers(r.headers); h.delete('content-length'); const bytes = new Uint8Array(body); log.push(`${n.slice(5)} 머리@${at()}`);
    return new Response(new ReadableStream({ async start(c) { c.enqueue(bytes.slice(0, 1)); await Bun.sleep(lateBody); try { c.enqueue(bytes.slice(1)); c.close(); } catch {} log.push(`${n.slice(5)} 본문@${at()}${req.signal.aborted ? '(끊김)' : ''}`); } }), { status: r.status, headers: h }); }
  return new Response(body, { status: r.status, headers: r.headers });
} });
const bff = Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: join(repo, 'apps/bff'), env: { PATH: process.env.PATH, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3012', BFF_ALLOWED_ORIGINS: web }, stdout: 'pipe', stderr: 'inherit' });
let reuse = 0;
void (async () => { const dec = new TextDecoder(); for await (const c of bff.stdout) { const s = dec.decode(c); reuse += s.split('auth_refresh_reuse_detected').length - 1; } })();
await waitFor(async () => { const r = await fetch('http://localhost:3012/ready'); if (!r.ok) throw new Error('x'); });
const server = Bun.spawn(['node', '.output/server/index.mjs'], { cwd: join(repo, 'apps/web'), env: { PATH: process.env.PATH, PORT: '3000', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3012' }, stdout: 'ignore', stderr: 'ignore' });
await waitFor(async () => { const r = await fetch('http://localhost:3000/login'); if (!r.ok) throw new Error('x'); });
const redis = new Bun.RedisClient(process.env.REDIS_TEST_URL!);
type Raw = Page & { send(m: string, p?: object): Promise<unknown> };
const text = async (p: Page) => String(await p.evaluate(`(document.body?.innerText ?? '')`).catch(() => ''));
const until = async (ok: () => Promise<boolean>, ms = 15_000) => { const s = performance.now(); while (performance.now() - s < ms) { if (await ok().catch(() => false)) return Math.round(performance.now() - s); await Bun.sleep(20); } return -1; };
const sees = (p: Page, t: string, ms?: number) => until(async () => (await text(p)).includes(t), ms);
const post = (p: Page, proc: string, body: object) => p.evaluate(`fetch('${api}/trpc/${proc}', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(body)}) }).then((r) => r.status)`);
const who = (p: Page) => p.evaluate(`fetch('${api}/trpc/auth.getCurrentUser', { credentials: 'include' }).then(async (r) => r.status + ' ' + ((await r.json()).result?.data?.user?.name ?? '없음'))`);
const path = (p: Page) => p.evaluate('location.pathname');
const go = (p: Page, to: string) => p.evaluate(`(window.__TSR_ROUTER__.navigate({ to: '${to}' }), 0)`);
const user = (name: string) => ({ email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name });
const native = async (proc: string, body: object, token?: string) => (await (await fetch(`http://localhost:3012/trpc/${proc}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })).json()).result?.data;
const fill = async (p: Page, u: { email: string; password: string }) => { await p.type('email', u.email); await p.type('password', u.password); };
const login = async (p: Page, u: { email: string; password: string }) => { await fill(p, u); await p.press('로그인'); };
const pressLast = (p: Page, label: string) => waitFor(() => p.evaluate(`(() => { const b = [...document.querySelectorAll('button')].filter((x) => x.innerText.trim() === '${label}' && !x.disabled); if (b.length < 2) throw new Error('확인 단추가 없다'); b.at(-1).click(); })()`));
const arrived = (n: string, count = 1, ms?: number) => until(async () => log.filter((l) => l.startsWith(`${n}:`)).length >= count, ms);
const line = async (p: Page) => (await text(p)).replace(/\s+/g, ' ').slice(0, 60);
const alertOf = (p: Page) => p.evaluate(`[...document.querySelectorAll('[role=alert],[role=status]')].map((x) => x.innerText.trim()).filter(Boolean).join(' / ') || [...document.querySelectorAll('*')].filter((x) => !x.children.length && /실패했어요|문제가 발생/.test(x.textContent)).map((x) => x.textContent).join(' / ')`);
const errors = async (p: Page) => (await p.read()).errors.map((e) => e.slice(0, 120)).join(' ; ');
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const A = (await chrome.openPage()) as Raw; const B = (await chrome.openPage()) as Raw;
const cookies = async () => (await B.cookieNames(api)).sort().join(',');
async function fresh() {
  await redis.send('FLUSHALL', []); hold.clear(); onArrive.clear(); reuse = 0;
  await A.open('about:blank'); await B.open('about:blank'); await B.open(`${web}/login`); await sees(B, '가입하기');
  for (const c of ['tooday_access', 'tooday_refresh']) await B.deleteCookie(c, api);
}
const begin = () => { log = []; t0 = performance.now(); };
async function screens(two: boolean, bPath = '/login', revoked = false) {
  await fresh(); const one = user('하나'), other = user('둘');
  const mine = await native('auth.signup', one); if (two) await native('auth.signup', other);
  if (bPath === '/login') { await B.open(`${web}/login`); await sees(B, '가입하기'); }
  if (await post(B, 'auth.login', { email: one.email, password: one.password }) !== 200) throw new Error('login');
  if (bPath !== '/login') { await B.open(`${web}${bPath}`); await sees(B, '비밀번호 변경'); }
  await A.open(`${web}/today`); await sees(A, '인사이트'); await Bun.sleep(700); await A.deleteCookie('tooday_access', api);
  if (revoked) await native('auth.logoutAll', {}, mine.accessToken);
  begin(); return { one, other };
}
const wrong = (u: { email: string }) => ({ email: u.email, password: 'not-the-password' });

if (part === 'core') for (let k = 0; k < REPS; k++) {
  for (const revoked of [false, true]) {
    const { other } = await screens(true, '/login', revoked); holdNext('auth.refresh', 3000); await fill(B, other);
    await go(A, '/projects'); await arrived('refresh'); const s = performance.now(); await B.press('로그인');
    await until(async () => (await path(B)) === '/today'); const took = Math.round(performance.now() - s); await Bun.sleep(4000);
    out(`갱신 ${revoked ? 401 : 200}이 3초 늦고 둘로 로그인: ${took}ms, 주인 "${await who(B)}", 앞 탭 ${await path(A)}, 앞 탭 오류 [${await errors(A)}] | ${log.join(' / ')}`);
  }
  { await screens(false, '/settings'); holdNext('auth.refresh', 3000); await go(A, '/projects'); await arrived('refresh');
    await B.press('로그아웃'); await pressLast(B, '로그아웃'); await Bun.sleep(4500);
    out(`갱신 200이 3초 늦고 로그아웃: 쿠키 [${await cookies()}], 앞 탭 ${await path(A)}, 뒤 탭 ${await path(B)}, 앞 탭 오류 [${await errors(A)}] | ${log.join(' / ')}`); }
  { const { one } = await screens(false); holdNext('auth.refresh', 60_000, 60_000, 60_000, 60_000, 60_000);
    await go(A, '/projects'); await arrived('refresh');
    for (let i = 0; i < 4; i++) { await Bun.sleep(6500); await login(B, wrong(one)); await arrived('login', i + 1); await Bun.sleep(300); }
    hold.clear(); await login(B, wrong(one)); await Bun.sleep(2500);
    const mid = await who(A); await A.deleteCookie('tooday_access', api); await go(A, '/insights'); await Bun.sleep(1500);
    out(`26초 동안 다섯 번 빼앗긴 갱신: 뒤 주인 "${mid}", 다음 갱신 뒤 주인 "${await who(A)}", 앞 탭 ${await path(A)}, 재사용 탐지 ${reuse}, 앞 탭 오류 [${await errors(A)}] | ${log.join(' / ')}`); }
  for (const block of [false, true]) {
    const { other } = await screens(true); holdNext('auth.refresh', 1500); await fill(B, other);
    await go(A, '/projects'); await arrived('refresh');
    if (block) { void A.evaluate(`(() => { const end = performance.now() + 3000; while (performance.now() < end); })()`).catch(() => {}); await Bun.sleep(150); }
    await B.press('로그인'); await until(async () => (await path(B)) === '/today'); await Bun.sleep(4500);
    out(`갱신 200이 1.5초 늦고 앞 탭의 코드가 ${block ? '3초 바쁨' : '한가함'}, 둘로 로그인: 주인 "${await who(B)}", 앞 탭 ${await path(A)} "${await line(A)}" | ${log.join(' / ')}`);
  }
}
if (part === 'cut') for (let k = 0; k < REPS; k++) {
  for (const [name, after] of [['1초', 1000], ['8초', 8000]] as const) {
    const { one } = await screens(false, '/settings'); await post(B, 'auth.refresh', {}); await A.open(`${web}/login`); await sees(A, '가입하기', 4000); begin();
    if ((await path(A)) !== '/login') out(`앞 탭이 로그인 화면이 아니다: ${await path(A)}`);
    const next = crypto.randomUUID(); holdNext('auth.changePassword', 10_000);
    await B.press('비밀번호 변경'); await B.type('current-password', one.password); await B.type('new-password', next); await B.press('변경하기'); await arrived('changePassword');
    await Bun.sleep(after); await login(A, wrong(one)); await arrived('login'); await Bun.sleep(600);
    const said = await alertOf(B); const owner = await who(B); const again = arm !== 'main';
    if (again) await B.press('변경하기').catch(() => {}); await Bun.sleep(again ? 2500 : 11_000);
    out(`비밀번호 변경의 답이 10초 늦고 ${name} 뒤 다른 탭에서 틀린 로그인: 변경 화면 "${said}", 그때 주인 "${owner}", ${again ? '다시 누른 뒤' : '끝난 뒤'} ${await path(B)} "${await alertOf(B)}" "${await line(B)}", 주인 "${await who(B)}" | ${log.join(' / ')}`);
  }
  for (const [name, open, confirm] of [['로그아웃', '로그아웃', ''], ['모두 로그아웃', '모든 기기에서 로그아웃', '모두 로그아웃'], ['계정 삭제', '계정 삭제', '영구 삭제']] as const) {
    const { one } = await screens(false, '/settings'); await A.open(`${web}/login`); await sees(A, '가입하기', 4000); begin();
    const proc = name === '로그아웃' ? 'logout' : name === '모두 로그아웃' ? 'logoutAll' : 'deleteAccount';
    await B.press(open); if (proc === 'deleteAccount') { await B.press('계속'); await B.type('password', one.password); }
    const act = () => (confirm ? B.press(confirm) : pressLast(B, open));
    await post(B, 'auth.refresh', {}); begin(); holdNext(`auth.${proc}`, 3000); await act(); await arrived(proc); await Bun.sleep(300);
    await login(A, wrong(one)); await arrived('login'); await Bun.sleep(600);
    const said = await alertOf(B); const owner = await who(B); const left = await cookies(); const where = await path(B);
    if (arm !== 'main') await act().catch(() => {}); await Bun.sleep(4000);
    out(`${name}의 답이 3초 늦고 다른 탭에서 틀린 로그인: 0.6초 뒤 ${where} "${said}" 주인 "${owner}" 쿠키 [${left}], ${arm !== 'main' ? '다시 누른 뒤' : '끝난 뒤'} ${await path(B)} 쿠키 [${await cookies()}] | ${log.join(' / ')}`);
  }
}
if (part === 'race') {
  const tally = new Map<string, number>(); const add = (k: string) => tally.set(k, (tally.get(k) ?? 0) + 1);
  for (let k = 0; k < REPS; k++) for (let d = 0; d <= 75; d += 5) {
    const { other } = await screens(true); let release = () => {}; const released = new Promise<void>((r) => { release = r; });
    holdNext('auth.refresh', () => released); await fill(B, other); await go(A, '/projects'); await arrived('refresh');
    const timer = Bun.sleep(d).then(release); await B.press('로그인'); await timer; await until(async () => (await path(B)) === '/today', 8000); await Bun.sleep(700);
    const cut = log.some((l) => l.includes('끊김')) ? '끊김' : '닿음'; const owner = await who(B); add(`로그인, 답 ${cut}, 주인 ${owner}`);
    if (owner !== '200 둘') out(`로그인 d=${d}: ${owner} | ${log.join(' / ')}`);
  }
  for (let k = 0; k < REPS; k++) for (let d = 0; d <= 45; d += 3) {
    await screens(false, '/settings'); let release = () => {}; const released = new Promise<void>((r) => { release = r; });
    holdNext('auth.refresh', () => released); await B.press('로그아웃'); await go(A, '/projects'); await arrived('refresh');
    const timer = Bun.sleep(d).then(release); await pressLast(B, '로그아웃'); await timer; await Bun.sleep(1200);
    const cut = log.some((l) => l.includes('끊김')) ? '끊김' : '닿음'; const left = await cookies(); add(`로그아웃, 답 ${cut}, 쿠키 [${left}], 앞 탭 ${await path(A)}, 뒤 탭 ${await path(B)}`);
    if (left) out(`로그아웃 d=${d}: [${left}] | ${log.join(' / ')}`);
  }
  for (const [k, n] of tally) out(`${n}번: ${k}`);
}
if (part === 'twice') {
  const twice = async (p: Raw, label: string, last = false) => {
    const box = (await waitFor(() => p.evaluate(`(() => { const b = [...document.querySelectorAll('button')].filter((x) => x.innerText.trim() === '${label}' && !x.disabled).at(${last ? -1 : 0}); if (!b) throw new Error('단추 없음'); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`))) as { x: number; y: number };
    await Bun.sleep(500); await p.send('Page.bringToFront'); const all: Promise<unknown>[] = [];
    for (const c of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) { all.push(p.send('Input.dispatchMouseEvent', { type, ...box, button: 'left', clickCount: c })); if (type === 'mouseReleased') await Bun.sleep(60); }
    await Promise.all(all);
  };
  const same = (p: Raw, label: string, last = false) => p.evaluate(`(() => { const b = [...document.querySelectorAll('button')].filter((x) => x.innerText.trim() === '${label}' && !x.disabled).at(${last ? -1 : 0}); b.click(); b.click(); })()`);
  for (let k = 0; k < REPS; k++) for (const [how, act, slow] of [['마우스 두 번', twice, 1], ['마우스 두 번, CPU 20배 느림', twice, 20], ['한 작업 안에서 click() 두 번', same, 1]] as const) {
    { await fresh(); const one = user('하나'); await native('auth.signup', one); await B.open(`${web}/login`); await sees(B, '가입하기'); await fill(B, one); await B.send('Emulation.setCPUThrottlingRate', { rate: slow }); begin();
      await act(B, '로그인'); await Bun.sleep(slow > 1 ? 6000 : 2500); await B.send('Emulation.setCPUThrottlingRate', { rate: 1 }); out(`로그인, ${how}: 주인 "${await who(B)}", ${await path(B)} | ${log.join(' / ')}`); }
    { const { one } = await screens(false, '/settings'); await post(B, 'auth.refresh', {}); await A.open('about:blank'); await B.press('비밀번호 변경'); await B.type('current-password', one.password); await B.type('new-password', crypto.randomUUID()); await B.send('Emulation.setCPUThrottlingRate', { rate: slow }); begin();
      await act(B, '변경하기'); await Bun.sleep(slow > 1 ? 6000 : 2500); await B.send('Emulation.setCPUThrottlingRate', { rate: 1 }); out(`비밀번호 변경, ${how}: 주인 "${await who(B)}", "${await alertOf(B)}" | ${log.join(' / ')}`); }
    { await screens(false, '/settings'); await post(B, 'auth.refresh', {}); await A.open('about:blank'); await B.press('로그아웃'); await Bun.sleep(400); await B.send('Emulation.setCPUThrottlingRate', { rate: slow }); begin();
      await act(B, '로그아웃', true); await Bun.sleep(slow > 1 ? 6000 : 2500); await B.send('Emulation.setCPUThrottlingRate', { rate: 1 }); out(`로그아웃, ${how}: 쿠키 [${await cookies()}], ${await path(B)} "${await alertOf(B)}" | ${log.join(' / ')}`); }
    { await screens(false, '/settings'); await post(B, 'auth.refresh', {}); await A.open('about:blank'); await B.press('모든 기기에서 로그아웃'); await Bun.sleep(400); await B.send('Emulation.setCPUThrottlingRate', { rate: slow }); begin();
      await act(B, '모두 로그아웃'); await Bun.sleep(slow > 1 ? 6000 : 2500); await B.send('Emulation.setCPUThrottlingRate', { rate: 1 }); out(`모두 로그아웃, ${how}: 쿠키 [${await cookies()}], ${await path(B)} "${await alertOf(B)}" | ${log.join(' / ')}`); }
  }
}
if (part === 'lock') {
  await A.open(`${web}/login`); await B.open(`${web}/login`); await sees(A, '가입하기'); await sees(B, '가입하기');
  const holder = A.evaluate(`(async () => { const c = { 끝남: 0, 빼앗김: 0, 끝났는데거절: 0, 안시작하고거절: 0, 따로샌오류: 0 }; addEventListener('unhandledrejection', () => c.따로샌오류++); const end = performance.now() + 25000;
    while (performance.now() < end) { let started = false, finished = false; const ms = Math.random() * 4; try { await navigator.locks.request('s', async () => { started = true; try { const until = performance.now() + ms; while (performance.now() < until) await fetch('data:,x'); if (Math.random() < 0.3) throw new Error('일'); } finally { finished = true; } }); c.끝남++; } catch (e) { if (!started) c.안시작하고거절++; else if (e.name === 'AbortError') finished ? c.끝났는데거절++ : c.빼앗김++; else c.끝남++; } } return JSON.stringify(c); })()`);
  const thief = B.evaluate(`(async () => { let n = 0, early = 0; const end = performance.now() + 24000; while (performance.now() < end) { await Promise.all([0, 1].map(async () => { let s = false; await navigator.locks.request('s', { steal: true }, async () => { s = true; n++; }).catch(() => { if (!s) early++; }); })); await new Promise((r) => setTimeout(r, Math.random() * 4)); } return n + '번 빼앗음, 시작 전에 거절 ' + early; })()`);
  out(`쥔 쪽 ${await holder} / 빼앗은 쪽 ${await thief}`);
}
if (part === 'body') for (let k = 0; k < 3; k++) for (const wide of [false, true]) {
  await fresh(); bodyLate.clear(); const one = user('하나'), other = user('둘'); await native('auth.signup', one); await native('auth.signup', other);
  await A.open(`${web}/login`); await sees(A, '가입하기'); await B.open(`${web}/login`); await sees(B, '가입하기'); await fill(A, one);
  if (wide) await A.evaluate(`(() => { const real = navigator.locks.request.bind(navigator.locks); navigator.locks.request = (name, options, run) => real(name, options, async () => { const r = await run(); await new Promise((ok) => setTimeout(ok, 1500)); return r; }); })()`);
  await fill(B, wrong(one)); begin(); bodyLate.set('auth.login', [2000]); await A.press('로그인'); await until(async () => log.some((l) => l.startsWith('login 머리'))); await Bun.sleep(300);
  await B.press('로그인'); await arrived('login', 2); await Bun.sleep(3500);
  out(`로그인의 머리는 왔고 본문이 2초 늦음, ${wide ? '잠금이 풀리기 전에' : '잠금이 풀린 뒤에'} 다른 탭의 틀린 로그인: 앞 탭 ${await path(A)}, 주인 "${await who(A)}", 앞 탭 오류 [${await errors(A)}] | ${log.join(' / ')}`);
  await A.open(`${web}/login`); 
}
if (part === 'again') for (let k = 0; k < 2; k++) {
  const { one } = await screens(false); holdNext('auth.refresh', 60_000, 60_000, 60_000, 60_000, 60_000); await go(A, '/projects'); await arrived('refresh');
  for (let i = 0; i < 5; i++) { await Bun.sleep(5300); if (i === 4) hold.clear(); await login(B, { email: one.email, password: `wrong-${i}` }); await arrived('login', i + 1); }
  await Bun.sleep(1500); const mid = await who(A); const where = await path(A); await A.deleteCookie('tooday_access', api); await go(A, '/insights'); await Bun.sleep(1500);
  out(`27초 동안 다섯 번 빼앗긴 갱신: 뒤 주인 "${mid}" ${where}, 다음 갱신 뒤 주인 "${await who(A)}" ${await path(A)}, 재사용 탐지 ${reuse}, 앞 탭 오류 [${await errors(A)}] | ${log.join(' / ')}`);
}
if (part === 'pw') for (let k = 0; k < REPS; k++) for (const [how, slow, key] of [['마우스 두 번', 1, false], ['마우스 두 번, CPU 20배 느림', 20, false], ['Enter 두 번', 1, true], ['Enter 두 번, CPU 20배 느림', 20, true]] as const) {
  const { one } = await screens(false, '/settings'); await post(B, 'auth.refresh', {}); await A.open('about:blank'); await B.press('비밀번호 변경'); await B.type('current-password', one.password); await B.type('new-password', crypto.randomUUID()); await Bun.sleep(800);
  await B.send('Page.bringToFront');
  const box = (await B.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.innerText.trim() === '변경하기'); b.scrollIntoView({ block: 'center' }); document.querySelector('input[name="new-password"]').focus(); const r = b.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2; return { x, y, hit: b.contains(document.elementFromPoint(x, y)) }; })()`)) as { x: number; y: number; hit: boolean };
  await B.send('Emulation.setCPUThrottlingRate', { rate: slow }); begin(); const all: Promise<unknown>[] = [];
  for (const c of [1, 2]) {
    if (key) { all.push(B.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }), B.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })); }
    else for (const type of ['mousePressed', 'mouseReleased']) all.push(B.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: c }));
    await Bun.sleep(80);
  }
  await Promise.all(all); await Bun.sleep(slow > 1 ? 5000 : 2000); await B.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  out(`비밀번호 변경, ${how}(단추 위 ${box.hit}): 주인 "${await who(B)}", "${await alertOf(B)}" | ${log.join(' / ')}`);
}
if (part === 'finish') {
  const built = await Bun.build({ entrypoints: [join(repo, 'apps/web/src/app/session-cookies.ts')], format: 'esm', target: 'browser' });
  const code = (await built.outputs[0]!.text()).replace(/export\s*\{([^}]*)\};?/, (_m, names: string) => `return {${names}};`);
  await A.open(`${web}/login`); await B.open(`${web}/login`); await sees(A, '가입하기'); await sees(B, '가입하기');
  for (const [kind, body] of [['바로 끝나는 일(이미 새 쿠키)', 'done++; return true;'], ['다음 작업에서 끝나는 일', 'await new Promise((r) => { const ch = new MessageChannel(); ch.port1.onmessage = r; ch.port2.postMessage(0); }); done++; return true;']]) {
    const gap = 0;
    const holder = A.evaluate(`(async () => { const m = (() => { ${code} })(); const c = { 성공: 0, 답을받았는데오류: 0, 다른오류: 0, 다시보냄: 0 }; const names = {}; const end = performance.now() + 14000;
      while (performance.now() < end) { let done = 0, sends = 0; try { await m.renewCookies(async (taken) => { sends++; ${body} }); c.성공++; } catch (e) { names[e.name] = (names[e.name] ?? 0) + 1; done ? c.답을받았는데오류++ : c.다른오류++; } if (sends > 1) c.다시보냄++; } return JSON.stringify({ ...c, names }); })()`);
    const thief = B.evaluate(`(async () => { const m = (() => { ${code} })(); const tick = (ms) => new Promise((r) => { const end = performance.now() + ms; const ch = new MessageChannel(); ch.port1.onmessage = () => (performance.now() < end ? ch.port2.postMessage(0) : r()); ch.port2.postMessage(0); }); let n = 0; const end = performance.now() + 13500; while (performance.now() < end) { await m.replaceCookies(async () => { n++; }).catch(() => {}); await tick(${gap} + Math.random() * 10); } return n; })()`);
    out(`실제 session-cookies.ts, ${kind}: 갱신 ${await holder}, 빼앗은 수 ${await thief}`);
  }
}
await chrome.close(); server.kill(); bff.kill(); process.exit(0);
