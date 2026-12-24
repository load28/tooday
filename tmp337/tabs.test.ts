// @vitest-environment jsdom
import { appendFileSync } from 'node:fs';
import { createMemoryHistory } from '@tanstack/react-router';
import { ACCOUNT_PARAM, accountTag, TRPC_ENDPOINT, type User } from '@tooday/shared';
import { it, vi } from 'vitest';
let reopened = 0;
vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));
vi.mock('@/app/reopen-page', () => ({ reopenPage: () => { reopened += 1; } }));
const OLD = process.env.ARM === 'main', FROM = Number(process.env.FROM ?? 1), BUDGET = Number(process.env.BUDGET ?? 60) * 1000;
const SEEDS = process.env.SEEDS?.split(',').map(Number);
const A: User = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', email: 'one@example.com', name: '하나' };
const B: User = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', email: 'two@example.com', name: '둘' };
const rng = (seed: number) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const micro = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
function fakeLocks() {
  type Req = { cb: () => Promise<unknown>; res: (x: unknown) => void; rej: (e: unknown) => void };
  let held: Req | undefined; const queue: Req[] = [];
  const free = (r: Req) => { if (held === r) { held = undefined; const n = queue.shift(); if (n) grant(n); } };
  const grant = (r: Req) => { held = r; void Promise.resolve().then(() => r.cb()).then((x) => { free(r); r.res(x); }, (e) => { free(r); r.rej(e); }); };
  return { request: (_: string, o: { steal?: boolean }, cb: () => Promise<unknown>) => new Promise((res, rej) => { const r = { cb, res, rej }; if (o.steal) { const prev = held; if (prev) prev.rej(new DOMException('stolen', 'AbortError')); grant(r); } else if (held) queue.push(r); else grant(r); }) };
}
type GetRouter = typeof import('@/router')['getRouter'];
const loaded: GetRouter[] = [];
const err = (httpStatus: number, code: string, appCode?: string) => Response.json({ error: { message: 'x', code: -32000, data: { code, httpStatus, appCode } } }, { status: httpStatus });
async function run(seed: number) {
  const trace: string[] = []; const r = rng(seed); const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
  const wait = async () => { if (r() < 0.45) await micro(Math.floor(r() * 45)); else await sleep(Math.floor(r() * 5)); };
  const sessions = new Map<number, User>([[1, A]]); let last = 1; let cookie: number | null = 1; let open = 0, calm = false;
  const sources = new Set<EventTarget & { readyState: number; tag: string | null }>();
  const answers: Record<string, object> = { 'task.snapshot': { tasks: [], projects: [], cursor: 1 }, 'task.projects': { projects: [] }, 'task.changes': { tasks: [], projects: [], cursor: 1, hasMore: false } };
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(String(input)); const path = url.pathname.replace(`${TRPC_ENDPOINT}/`, ''); const tag = url.searchParams.get(ACCOUNT_PARAM); const { signal } = init; const sid = cookie; open += 1; trace.push(`보냄 ${path} 쿠키${sid}`);
    const cut = new Promise<never>((_, rej) => { if (signal?.aborted) rej(signal.reason); signal?.addEventListener('abort', () => rej(signal.reason)); }); cut.catch(() => {});
    const leaving = /logout|logoutAll|deleteAccount/.test(path); const fate = calm ? 'ok' : leaving ? pick(['ok', 'ok', 'ok', 'ok', 'down', 'lost'] as const) : r() < 0.03 ? 'down' : 'ok';
    const serve = (): [Response, (() => void)?] => {
      if (fate === 'down') return [err(503, 'SERVICE_UNAVAILABLE')];
      const user = sid === null ? undefined : sessions.get(sid);
      if (path === 'auth.login') { const s = ++last; sessions.set(s, B); return [Response.json({ result: { data: { user: B } } }), () => { cookie = s; }]; }
      if (path === 'auth.logout') { if (sid !== null) sessions.delete(sid); return [Response.json({ result: { data: { ok: true } } }), () => { cookie = null; }]; }
      if (path === 'auth.getCurrentUser') return [sid === null ? Response.json({ result: { data: { user: null } } }) : user ? Response.json({ result: { data: { user } } }) : err(401, 'UNAUTHORIZED')];
      if (!user) return [err(401, 'UNAUTHORIZED')];
      if (path === 'auth.refresh') return [Response.json({ ok: true })];
      if (tag && tag !== accountTag(user.id)) return [err(409, 'CONFLICT', 'ACCOUNT_CHANGED')];
      if (leaving) { for (const [k, u] of [...sessions]) if (u.id === user.id) sessions.delete(k); return [Response.json({ result: { data: { ok: true } } }), () => { cookie = null; }]; }
      return [Response.json({ result: { data: answers[path] } })];
    };
    try {
      if (!calm) await Promise.race([wait(), cut]).catch((e) => { if (r() < 0.4) serve(); throw e; });
      const [res, deliver] = serve();
      if (!calm) await Promise.race([wait(), cut]);
      if (fate === 'lost') throw new TypeError('Failed to fetch');
      deliver?.(); trace.push(`답 ${path} ${res.status} 쿠키${cookie}`); return res;
    } finally { open -= 1; }
  });
  vi.stubGlobal('EventSource', class extends EventTarget { static CLOSED = 2; readyState = 1; tag: string | null; constructor(u: string) { super(); this.tag = new URL(u).searchParams.get(ACCOUNT_PARAM); sources.add(this as never); } close() { this.readyState = 2; sources.delete(this as never); } });
  const locks = r() < 0.8; Object.defineProperty(navigator, 'locks', { configurable: true, value: locks ? fakeLocks() : undefined });
  window.localStorage.clear(); reopened = 0; const count = r() < 0.35 ? 1 : 2;
  const tabs = loaded.slice(0, count).map((getRouter, id) => {
    const router = getRouter(); const { auth, taskCacheSession } = router.options.context; const path = () => router.state.location.pathname;
    router.update({ ...router.options, history: createMemoryHistory({ initialEntries: ['/today', '/settings'], initialIndex: 1 }) });
    let mounted = 0; router.subscribe('onResolved', () => { if (path() !== '/settings') mounted += 1; });
    const did: string[] = []; const raw = did.push.bind(did); did.push = (...x: string[]) => { trace.push(`탭${id} ${x.join()} @${path()}`); return raw(...x); }; router.subscribe('onResolved', () => trace.push(`탭${id} → ${path()}`));
    const press = async (k: 'logout' | 'logoutAll' | 'deleteAccount') => { if (!auth.hasUser() || path() === '/login') return; did.push('나가기 누름'); const m = mounted, on = path() === '/settings'; await (k === 'deleteAccount' ? auth.commands.deleteAccount({ password: 'x' }) : auth.commands[k]()).then(() => { did.push('나가기 성공'); if (OLD && on && m === mounted) void router.navigate({ to: '/login' }); }, () => did.push('나가기 실패')); };
    const login = async () => { if (path() !== '/login' || router.state.status !== 'idle' || auth.hasUser()) return; did.push('로그인 누름'); await auth.commands.login({ email: B.email, password: 'x' }).then(() => { did.push('로그인 성공'); return router.navigate({ to: '/today' }); }, () => did.push('로그인 실패')); };
    return { id, router, auth, taskCacheSession, path, did, press, login };
  });
  type Tab = (typeof tabs)[number];
  calm = true; for (const t of tabs) await t.router.load(); calm = false;
  const nav = (to: '/today' | '/projects' | '/settings') => (t: Tab) => (t.path() === '/login' ? undefined : t.router.navigate({ to }));
  const steps: ((t: Tab) => unknown)[] = [(t) => t.press('logout'), (t) => t.press('logoutAll'), (t) => t.press('deleteAccount'), (t) => t.press('logout'), nav('/today'), nav('/projects'), nav('/settings'), (t) => t.router.history.back(), (t) => t.login(), (t) => t.login(), (t) => t.login(),
    () => { if (r() < 0.3) sessions.clear(); }, () => { vi.setSystemTime(Date.now() + 16 * 60_000); window.dispatchEvent(new Event('visibilitychange')); },
    () => { for (const s of [...sources]) if (cookie === null || !sessions.has(cookie)) { s.readyState = 2; s.dispatchEvent(new Event('error')); } }];
  const running: Promise<unknown>[] = [Promise.resolve(tabs[0]!.press(pick(['logout', 'logoutAll', 'deleteAccount'] as const)))];
  const n = 2 + Math.floor(r() * 7); for (let i = 0; i < n; i++) { await wait(); if (r() < 0.25) await sleep(6); running.push(Promise.resolve(pick(steps)(pick(tabs))).catch(() => {})); }
  await Promise.all(running); for (let still = 0; still < 4; ) { await sleep(3); still = open === 0 && tabs.every((t) => t.router.state.status === 'idle') ? still + 1 : 0; }
  const problems: string[] = []; let kind = '';
  for (const t of tabs) {
    const done = t.did.filter((x) => x.endsWith('성공')); const end = done.at(-1); const owner = cookie === null ? undefined : sessions.get(cookie); const many = count === 2 ? '두 탭' : '한 탭';
    if (end) kind += end.startsWith('나가기') ? '나감 ' : '로그인함 ';
    if (end === '나가기 성공' && t.path() !== '/login') problems.push(`${many}: 나가기가 성공했는데 앱에 남음`);
    if (end === '나가기 성공' && t.path() === '/login' && t.auth.hasUser()) problems.push(`${many}: 로그인 화면인데 사용자가 있음`);
    if (end === '로그인 성공' && t.did.at(-1) === '로그인 성공' && owner?.id === B.id && !reopened && (t.path() === '/login' || !t.auth.hasUser())) problems.push(`${many}: 새로 로그인했는데 로그인 화면 (${t.did.slice(0, t.did.lastIndexOf('로그인 누름')).filter((x) => x === '나가기 누름').length}번 나가기, 잠금 ${locks ? '있음' : '없음'})`);
    if (!end && owner && !reopened && t.path() === '/login') problems.push(`${many}: 세션이 살아 있는데 로그인 화면 (잠금 ${locks ? '있음' : '없음'}, ${t.did.at(-1) ?? '아무것도 안 누름'})`);
    if (t.path() !== '/login' && !owner && t.did.includes('나가기 실패')) problems.push(`~${many}: 나가기 실패, 서버 세션 끝, 다음 요청 전이라 앱에 있음`);
  }
  if (problems.some((p) => p.includes('새로 로그인했는데'))) appendFileSync('/tmp/trace', `## [${process.env.ARM}] 씨앗 ${seed}: ${trace.filter((x) => !x.includes('task.')).join(' · ')}\n`);
  await Promise.all(tabs.map((t) => Promise.all([t.taskCacheSession.clear(), t.auth.dispose()])));
  return { problems, kind: kind.trim() || '-' };
}
it('두 탭 무작위', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {}); const loose: string[] = []; process.on('unhandledRejection', (e) => loose.push(String(e).slice(0, 80)));
  for (let i = 0; i < 2; i++) { vi.resetModules(); loaded.push((await import('@/router')).getRouter); }
  if (loaded[0] === loaded[1]) throw new Error('탭이 모듈을 함께 쓴다');
  const t0 = performance.now(); const kinds: Record<string, number> = {}, bad: Record<string, number> = {}, first: Record<string, number> = {}; let n = 0;
  for (let seed = SEEDS ? SEEDS[0]! : FROM; performance.now() - t0 < BUDGET; seed = SEEDS ? SEEDS[n % SEEDS.length]! : seed + 1) {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    const x = await Promise.race([run(seed), sleep(8000).then(() => ({ problems: ['8초 안에 끝나지 않음'], kind: '-' }))]); vi.useRealTimers(); n += 1; for (const k of x.kind.split(' ')) kinds[k] = (kinds[k] ?? 0) + 1;
    for (const p of x.problems) { bad[p] = (bad[p] ?? 0) + 1; first[p] ??= seed; }
  }
  appendFileSync('/tmp/fuzz', `## [${process.env.ARM}] ${n}개 탭별 끝 ${JSON.stringify(kinds)}\n${Object.keys(bad).map((k) => `## [${process.env.ARM}]   ${k}: ${bad[k]} (처음 ${first[k]})`).join('\n')}\n## 놓친 거절 ${loose.length} ${[...new Set(loose)].slice(0, 4).join(' / ')}\n`);
}, 900_000);
