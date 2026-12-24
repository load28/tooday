// @vitest-environment jsdom
import { appendFileSync } from 'node:fs';
import { createMemoryHistory } from '@tanstack/react-router';
import { TRPC_ENDPOINT, type User } from '@tooday/shared';
import { it, vi } from 'vitest';
import { getRouter } from '@/router';
let reopened = 0, locks = true;
vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));
vi.mock('@/app/reopen-page', () => ({ reopenPage: () => { reopened += 1; } }));
const OLD = process.env.ARM === 'main', FROM = Number(process.env.FROM ?? 1), BUDGET = Number(process.env.BUDGET ?? 60) * 1000;
const A: User = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', email: 'one@example.com', name: '하나' };
const B: User = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', email: 'two@example.com', name: '둘' };
const rng = (seed: number) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const micro = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
function fakeLocks() {
  type Req = { cb: () => Promise<unknown>; res: (x: unknown) => void; rej: (e: unknown) => void };
  let held: Req | undefined; const queue: Req[] = [];
  const grant = (r: Req) => { held = r; void Promise.resolve().then(() => r.cb()).then((x) => { if (held === r) { held = undefined; next(); } r.res(x); }, (e) => { if (held === r) { held = undefined; next(); } r.rej(e); }); };
  const next = () => { const r = queue.shift(); if (r) grant(r); };
  return { request: (_: string, o: { steal?: boolean }, cb: () => Promise<unknown>) => new Promise((res, rej) => { const r = { cb, res, rej }; if (o.steal) { const prev = held; if (prev) prev.rej(new DOMException('stolen', 'AbortError')); grant(r); } else if (held) queue.push(r); else grant(r); }) };
}
async function run(seed: number) {
  const r = rng(seed); const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
  const wait = async () => { const k = r(); if (k < 0.45) await micro(Math.floor(r() * 45)); else await sleep(Math.floor(r() * 5)); };
  let user: User | null = A; const log: string[] = []; let open = 0; let calm = false; const sources = new Set<EventTarget & { readyState: number }>();
  const answers: Record<string, object> = { 'task.snapshot': { tasks: [], projects: [], cursor: 1 }, 'task.projects': { projects: [] }, 'task.changes': { tasks: [], projects: [], cursor: 1, hasMore: false } };
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(String(input)); const path = url.pathname.replace(`${TRPC_ENDPOINT}/`, ''); const { signal } = init; open += 1; log.push(path);
    const cut = new Promise<never>((_, rej) => { if (signal?.aborted) rej(signal.reason); signal?.addEventListener('abort', () => rej(signal.reason)); }); cut.catch(() => {});
    const leaving = /logout|logoutAll|deleteAccount/.test(path); const fate = leaving && !calm ? pick(['ok', 'ok', 'ok', 'down', 'lost'] as const) : 'ok';
    try {
      if (!calm) await Promise.race([wait(), cut]);
      const no = () => Response.json({ error: { message: 'x', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401 } } }, { status: 401 });
      let res: Response;
      if (fate === 'down') res = Response.json({ error: { message: 'x', code: -32603, data: { code: 'SERVICE_UNAVAILABLE', httpStatus: 503 } } }, { status: 503 });
      else if (path === 'auth.getCurrentUser') res = Response.json({ result: { data: { user } } });
      else if (path === 'auth.login') { user = B; res = Response.json({ result: { data: { user: B } } }); }
      else if (path === 'auth.logout') { user = null; res = Response.json({ result: { data: { ok: true } } }); }
      else if (!user) res = no();
      else if (leaving) { user = null; res = Response.json({ result: { data: { ok: true } } }); }
      else if (path === 'auth.refresh') res = Response.json({ ok: true });
      else res = Response.json({ result: { data: answers[path] } });
      if (user === null && leaving && r() < 0.5) void (async () => { await wait(); for (const s of [...sources]) if (!user) { s.readyState = 2; s.dispatchEvent(new Event('error')); } })();
      if (!calm) await Promise.race([wait(), cut]);
      if (fate === 'lost') throw new TypeError('Failed to fetch');
      return res;
    } finally { open -= 1; }
  });
  vi.stubGlobal('EventSource', class extends EventTarget { static CLOSED = 2; readyState = 1; constructor() { super(); sources.add(this); } close() { this.readyState = 2; sources.delete(this); } });
  Object.defineProperty(navigator, 'locks', { configurable: true, value: (locks = r() < 0.8) ? fakeLocks() : undefined });
  window.localStorage.clear(); reopened = 0;
  const router = getRouter(); const { auth, taskCacheSession } = router.options.context; const path = () => router.state.location.pathname;
  router.update({ ...router.options, history: createMemoryHistory({ initialEntries: ['/today', '/settings'], initialIndex: 1 }) });
  calm = true; await router.load(); calm = false;
  let ok = 0, failed = 0; const commands = [() => auth.commands.logout(), () => auth.commands.logoutAll(), () => auth.commands.deleteAccount({ password: 'x' })];
  let pressed = 0; const press = async () => { pressed += 1; const settings = path() === '/settings'; await pick(commands)().then(() => { ok += 1; if (OLD && settings && router.state.resolvedLocation?.pathname === '/settings') void router.navigate({ to: '/login' }); }, () => { failed += 1; }); };
  const steps = [press, press, () => router.navigate({ to: '/today' }), () => router.navigate({ to: '/projects' }), () => router.navigate({ to: '/settings' }), async () => router.history.back(), async () => { user = null; }, async () => { const t = Date.now() + 16 * 60_000; vi.setSystemTime(t); window.dispatchEvent(new Event('visibilitychange')); }] as const;
  const running: Promise<unknown>[] = [press()];
  const n = 1 + Math.floor(r() * 4); for (let i = 0; i < n; i++) { await wait(); running.push(Promise.resolve(pick(steps)()).catch(() => {})); }
  let early = false;
  if (r() < 0.5) { for (let i = 0; i < 40 && !early; i++) { if (path() === '/login' && router.state.status === 'idle' && user === null) early = true; else await sleep(1); } if (early) { await micro(Math.floor(r() * 20)); } }
  const problems: string[] = [];
  const quiet = async () => { for (let still = 0; still < 4; ) { await sleep(3); still = open === 0 && router.state.status === 'idle' ? still + 1 : 0; } };
  const login = async () => { let done = false; await auth.commands.login({ email: B.email, password: 'x' }).then(() => { done = true; }, () => {}); if (done) await router.navigate({ to: '/today' }); return done; };
  let logged = false; const okBefore = ok;
  if (early) logged = await login();
  await Promise.all(running); await quiet();
  if (early) {
    if (!logged) problems.push('곧바로 한 로그인이 끊김');
    else if (path() !== '/today' || (await auth.resolveUser())?.id !== B.id || taskCacheSession.userId !== B.id) problems.push(`새로 로그인한 뒤 어긋남 ${path()}${ok > okBefore ? ' (늦은 성공)' : ''}`);
  } else {
    const known = await auth.resolveUser(); const at = path();
    if (ok > 0 && at !== '/login') problems.push(`성공했는데 ${at.replace(/.*/, '앱에 남음')}`);
    if (ok > 0 && (taskCacheSession.userId || known)) problems.push('성공했는데 사용자나 업무 캐시가 남음');
    if (user && at === '/login') problems.push('세션이 있는데 로그인 화면');
    if (!user && !ok && at !== '/login') { problems.push('~답을 못 받고 앱에 있음'); calm = true; await router.navigate({ to: at === '/projects' ? '/insights' : '/projects' }).catch(() => {}); await taskCacheSession.get(A.id).pull().catch(() => {}); await quiet(); if (path() !== '/login') problems.push(`다음 요청 뒤에도 ${path()}`); }
    if (path() === '/login') { calm = true; if (!(await login())) problems.push('나중 로그인이 끊김'); await quiet(); if (path() !== '/today' || taskCacheSession.userId !== B.id) problems.push(`나중 로그인 뒤 어긋남 ${path()}`); }
  }
  for (const [i, p] of problems.entries()) if (!p.startsWith('~')) problems[i] = `${p} | 잠금 ${locks ? '있음' : '없음'}, 누름 ${pressed}, 서버 ${user ? user.name : '없음'}`;
  if (reopened) problems.push('~새로 열기');
  await Promise.all([taskCacheSession.clear(), auth.dispose()]); vi.useRealTimers();
  return { problems, kind: early ? '곧바로 다시 로그인' : ok ? '성공' : failed ? '실패·유실' : '-', log };
}
it('fuzz', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {}); const loose: string[] = []; process.on('unhandledRejection', (e) => loose.push(String(e).slice(0, 80)));
  const t0 = performance.now(); const kinds: Record<string, number> = {}, bad: Record<string, number> = {}, first: Record<string, number> = {}; let n = 0;
  for (let seed = FROM; performance.now() - t0 < BUDGET; seed++) {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    const x = await Promise.race([run(seed), sleep(8000).then(() => ({ problems: ['8초 안에 끝나지 않음'], kind: '-', log: [] }))]); n += 1; kinds[x.kind] = (kinds[x.kind] ?? 0) + 1;
    for (const p of x.problems) { bad[p] = (bad[p] ?? 0) + 1; first[p] ??= seed; }
  }
  appendFileSync('/tmp/fuzz', `## [${process.env.ARM}] ${n}개 ${JSON.stringify(kinds)}\n${Object.keys(bad).map((k) => `## [${process.env.ARM}]   ${k}: ${bad[k]} (처음 ${first[k]})`).join('\n')}\n## 놓친 거절 ${loose.length} ${[...new Set(loose)].slice(0, 4).join(' / ')}\n`);
}, 600_000);
