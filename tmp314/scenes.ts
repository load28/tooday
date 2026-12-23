import { join } from 'node:path';
import { type Page, startChrome, waitFor } from './chrome.ts';

const repo = join(import.meta.dir, '..');
const only = process.argv[2]?.split(',');
const webRepo = process.env.WEB_REPO ?? repo;
const bffRepo = process.env.BFF_REPO ?? repo;
const hostsWanted = process.env.HOSTS ?? 'both';
const id = () => crypto.randomUUID();
const newUser = (name: string) => ({ email: `${name}-${id()}@tooday.app`, name, password: id() });
type Person = ReturnType<typeof newUser>;
const today = new Date().toISOString().slice(0, 10);
const NATIVE = { 'content-type': 'application/json', 'X-Client': 'native' };
interface Seen { at: number; name: string; account: string | null; status: number; from: 'browser' | 'ssr'; cookie: boolean }

async function world(webHost: string, apiHost: string) {
  const docs: { at: number; path: string; cut: boolean; done?: number }[] = [];
  const calls: Seen[] = [];
  const state = { docDelayMs: 0 };
  const strip = (headers: Headers) => { const h = new Headers(headers); h.delete('accept-encoding'); return h; };
  const web = Bun.serve({
    port: 0, hostname: '0.0.0.0', idleTimeout: 60,
    async fetch(request) {
      const url = new URL(request.url);
      const doc = { at: Date.now(), path: url.pathname, cut: false, done: undefined as number | undefined };
      const isDoc = request.headers.get('accept')?.includes('text/html');
      if (isDoc) {
        docs.push(doc);
        request.signal.addEventListener('abort', () => { doc.cut = doc.done === undefined; });
        if (state.docDelayMs) await Bun.sleep(state.docDelayMs);
      }
      const answer = await fetch(`http://localhost:3100${url.pathname}${url.search}`, { headers: strip(request.headers), redirect: 'manual' });
      if (!doc.cut) doc.done = Date.now();
      return answer;
    },
  });
  const gate = Bun.serve({
    port: 3102, hostname: '0.0.0.0', idleTimeout: 255,
    async fetch(request) {
      const url = new URL(request.url);
      const answer = await fetch(`http://localhost:3103${url.pathname}${url.search}`, { method: request.method, headers: strip(request.headers), body: request.method === 'GET' || request.method === 'OPTIONS' ? undefined : await request.arrayBuffer(), redirect: 'manual', signal: request.signal });
      if (request.method !== 'OPTIONS' && url.pathname !== '/ready') calls.push({ at: Date.now(), name: url.pathname.replace('/trpc/', ''), account: url.searchParams.get('account'), status: answer.status, from: request.headers.get('origin') ? 'browser' : 'ssr', cookie: !!request.headers.get('cookie') });
      return answer;
    },
    error: () => new Response(null, { status: 499 }),
  });
  const webOrigin = `http://${webHost}:${web.port}`;
  const api = `http://${apiHost}:3102`;
  const bff = Bun.spawn(['bun', '--no-env-file', '--no-install', 'src/index.ts'], {
    cwd: join(bffRepo, 'apps/bff'),
    env: { PATH: process.env.PATH, DATABASE_URL: process.env.PG_TEST_URL, REDIS_URL: process.env.REDIS_TEST_URL, BFF_PORT: '3103', BFF_ALLOWED_ORIGINS: webOrigin, BFF_RATE_LIMIT_SIGNUP_IP: '1000', BFF_RATE_LIMIT_LOGIN_IP: '1000', BFF_SSE_MAX_LIFETIME_MS: process.env.SSE_LIFE ?? '900000' },
    stdout: 'ignore', stderr: 'inherit',
  });
  const server = Bun.spawn(['node', '.output/server/index.mjs'], {
    cwd: join(webRepo, 'apps/web'),
    env: { PATH: process.env.PATH, PORT: '3100', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3102' },
    stdout: 'ignore', stderr: 'inherit',
  });
  for (const url of ['http://localhost:3103/ready', 'http://localhost:3100/login']) await waitFor(async () => { if (!(await fetch(url)).ok) throw new Error(url); });
  return { webOrigin, api, docs, calls, state,
    async stop() { server.kill(); bff.kill(); await Promise.all([server.exited, bff.exited]); await web.stop(true); await gate.stop(true); } };
}
type World = Awaited<ReturnType<typeof world>>;

async function native(procedure: string, body: object, token?: string) {
  const answer = await fetch(`http://localhost:3103/trpc/${procedure}`, { method: 'POST', headers: { ...NATIVE, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const json = (await answer.json()) as any;
  if (!answer.ok) throw new Error(`${procedure} ${answer.status} ${JSON.stringify(json)}`);
  return json.result.data;
}
async function person(name: string) {
  const who = newUser(name);
  const { accessToken, user } = await native('auth.signup', who);
  const addTask = (title: string, projectId: string | null = null) => native('task.create', { id: id(), title, projectId, date: today, startAt: '09:00', durationMin: 30 }, accessToken).then((r) => r.task);
  const addProject = (title: string) => native('task.createProject', { id: id(), name: title, color: 'blue' }, accessToken).then((r) => r.project);
  const rows = async () => {
    const answer = await fetch(`http://localhost:3103/trpc/task.changes?input=${encodeURIComponent('{"cursor":0}')}`, { headers: { ...NATIVE, Authorization: `Bearer ${accessToken}` } });
    const { result } = (await answer.json()) as any;
    if (!result) return `HTTP ${answer.status}`;
    return { 업무: result.data.tasks.map((t: any) => `${t.title}/${t.status}${t.deleted ? '/지움' : ''}`), 프로젝트: result.data.projects.map((p: any) => p.name) };
  };
  return { ...who, id: user.id as string, tag: (user.id as string).slice(-8), token: accessToken as string, addTask, addProject, rows };
}
type P = Awaited<ReturnType<typeof person>>;

const post = (page: Page, w: World, procedure: string, body: object) =>
  page.evaluate(`fetch('${w.api}/trpc/${procedure}', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.status)`);
const login = (page: Page, w: World, p: Person) => post(page, w, 'auth.login', { email: p.email, password: p.password });
const logout = (page: Page, w: World) => post(page, w, 'auth.logout', {});
const until = (page: Page, label: string, expression: string, ms = 20_000) => waitFor(async () => { if (!(await page.evaluate(expression))) throw new Error(`기다림: ${label} ${JSON.stringify(await page.evaluate('[location.pathname, document.body.innerText.slice(0,160)]'))}`); }, ms);
const has = (text: string) => `document.body.innerText.includes(${JSON.stringify(text)})`;
const tap = (page: Page, label: string, ms = 20_000) => waitFor(() => page.evaluate(`{ const all = [...document.querySelectorAll('a, button, [role=radio], [role=button]')].filter((e) => !e.disabled && (e.textContent.trim().includes(${JSON.stringify(label)}) || e.getAttribute('aria-label')?.includes(${JSON.stringify(label)}))); const a = all.sort((x, y) => x.textContent.length - y.textContent.length)[0]; if (!a) throw new Error(${JSON.stringify(label)} + ' 없음: ' + location.pathname + ' ' + document.body.innerText.slice(0, 200)); a.click(); }`), ms);
const go = (page: Page, path: string) => page.evaluate(`history.pushState({}, '', '${path}'); window.dispatchEvent(new PopStateEvent('popstate', { state: {} }))`);
const mark = (page: Page) => page.evaluate('window.mark = 1');
const same = (page: Page) => page.evaluate('window.mark === 1');
const screen = (page: Page, n = 140) => page.evaluate(`[location.pathname, document.body.innerText.replace(/\\s+/g, ' ').slice(0, ${n})]`);
const later = (page: Page, minutes = 16) => page.evaluate(`{ const now = Date.now.bind(Date); Date.now = () => now() + ${minutes} * 60000; window.dispatchEvent(new Event('visibilitychange')); }`);
const tally = (calls: Seen[]) => Object.fromEntries(Object.entries(Object.groupBy(calls, ({ name, status, account, from }) => `${from} ${name} ${status} ${account === null ? '안밝힘' : account === '' ? '빈값' : '밝힘'}`)).map(([k, v]) => [k, v?.length]));
const docsOf = (w: World, from: number) => w.docs.map((d) => `${d.at - from}ms ${d.path}${d.cut ? ' 끊김' : ''}`);

type Scene = (open: () => Promise<Page>, w: World) => Promise<object>;

async function signedInTab(open: () => Promise<Page>, w: World, p: Person, path: string, ready: string) {
  const other = await open(); await other.open(`${w.webOrigin}/login`); await login(other, w, p);
  const tab = await open(); await tab.open(`${w.webOrigin}${path}`); await until(tab, ready, has(ready)); await Bun.sleep(700); await mark(tab);
  return { other, tab };
}

async function together(open: () => Promise<Page>, w: World, additions: number) {
  const [a, b] = [await person('first'), await person('second')]; for (let i = 0; i < 11; i++) await a.addTask(`앞업무${i}`);
  const { other, tab } = await signedInTab(open, w, a, '/projects', '프로젝트'); await go(tab, '/insights'); await until(tab, '인사이트', has('밀린 일')); await Bun.sleep(700);
  await login(other, w, b); w.calls.length = 0; w.docs.length = 0; w.state.docDelayMs = 3000; const from = Date.now();
  const phone = (async () => { for (let i = 0; i < additions; i++) { await a.addTask(`휴대폰${i}`); await Bun.sleep(500); } })();
  void tab.evaluate(`{ window.kept = []; setInterval(() => { const text = document.body.innerText.replace(/\\s+/g, ' ').slice(0, 90); if (window.kept.at(-1) !== text) { window.kept.push(text); sessionStorage.setItem('kept', JSON.stringify(window.kept)); } }, 50); }`);
  await go(tab, '/projects'); await Bun.sleep(150); await go(tab, '/insights');
  const took = await until(tab, '새 문서', 'window.mark !== 1', 60_000).then(() => Date.now() - from, () => '안 열림'); await phone; w.state.docDelayMs = 0; await Bun.sleep(5000);
  return { ms: took, 문서: docsOf(w, from), 거절: tally(w.calls.filter((c) => c.status === 409)), 여는동안보인화면: await tab.evaluate(`JSON.parse(sessionStorage.getItem('kept') ?? 'null')`), 화면: await screen(tab, 60) };
}

const scenes: Record<string, Scene> = {
  async 둘러보기(open, w) {
    const a = await person('first'); const project = await a.addProject('첫프로젝트'); const t = await a.addTask('첫업무', project.id);
    const { tab } = await signedInTab(open, w, a, '/today', '첫업무');
    w.calls.length = 0;
    const steps: Record<string, unknown> = {};
    const step = async (name: string, work: () => Promise<unknown>) => { steps[name] = await work().then(() => 'ok', (e) => String(e).slice(0, 220)); await Bun.sleep(500); };
    await step('프로젝트', async () => { await go(tab, '/projects'); await until(tab, '프로젝트', has('첫프로젝트')); });
    await step('프로젝트 상세', async () => { await go(tab, `/projects/${project.id}`); await until(tab, '상세', has('첫업무')); });
    await step('인사이트', async () => { await go(tab, '/insights'); await until(tab, '인사이트', has('일정이 10개')); });
    await step('새 업무', async () => { await go(tab, '/tasks/new'); await tab.type('title', '둘째업무'); await tab.press('만들기'); await until(tab, '오늘', has('둘째업무')); });
    await step('업무 상세', async () => { await go(tab, `/tasks/${t.id}`); await until(tab, '업무', has('이 태스크 삭제')); });
    await step('지우기', async () => { await tap(tab, '이 태스크 삭제'); await Bun.sleep(500); });
    await step('비밀번호 변경', async () => { await go(tab, '/settings'); await until(tab, '설정', has(a.email)); await tap(tab, '비밀번호 변경'); await tab.type('current-password', a.password); await tab.type('new-password', id()); await tab.press('변경하기'); await until(tab, '바꿈', has('비밀번호를 바꿨어요')); });
    await step('모든 기기에서 로그아웃', async () => { await tab.press('모든 기기에서 로그아웃'); await tab.press('모두 로그아웃'); await until(tab, '로그인 화면', `location.pathname === '/login'`); });
    return { steps, 요청: tally(w.calls), 그대로: await same(tab), 화면: await screen(tab, 60) };
  },
  async 만료뒤저장(open, w) {
    const [a, b] = [await person('first'), await person('second')];
    const { other, tab } = await signedInTab(open, w, a, '/tasks/new', '새 태스크'); await tab.type('title', '앞사람 글');
    await logout(other, w); await login(other, w, b); await tab.deleteCookie('tooday_access', w.api);
    w.calls.length = 0; w.docs.length = 0; const from = Date.now(); await tab.press('만들기'); await Bun.sleep(5000);
    return { 앞: await a.rows(), 뒤: await b.rows(), 문서: docsOf(w, from), 첫요청들: w.calls.slice(0, 4).map((c) => `${c.name} ${c.status} ${c.account === b.tag ? '뒤' : c.account === a.tag ? '앞' : c.account}`), 그대로: await same(tab), 화면: await screen(tab) };
  },
  async 만료뒤가만히(open, w) {
    const [a, b] = [await person('first'), await person('second')]; await a.addTask('앞업무');
    const { other, tab } = await signedInTab(open, w, a, '/today', '앞업무');
    await login(other, w, b); await tab.deleteCookie('tooday_access', w.api); w.calls.length = 0; w.docs.length = 0; const from = Date.now();
    const took = await until(tab, '새 문서', 'window.mark !== 1', 60_000).then(() => Date.now() - from, () => '60초 안에 열리지 않음'); await Bun.sleep(4000);
    return { ms: took, 문서: docsOf(w, from), 요청들: w.calls.slice(0, 5).map((c) => `${c.name} ${c.status} ${c.account === b.tag ? '뒤' : c.account === a.tag ? '앞' : c.account}`), 앞업무보임: await tab.evaluate(has('앞업무')) };
  },
  async 상세화면(open, w) {
    const out: Record<string, unknown> = {};
    for (const kind of ['업무', '프로젝트']) {
      const [a, b] = [await person('first'), await person('second')]; const project = await a.addProject('앞프로젝트'); const t = await a.addTask('앞업무', project.id);
      const { other, tab } = await signedInTab(open, w, a, kind === '업무' ? `/tasks/${t.id}` : `/projects/${project.id}`, kind === '업무' ? '이 태스크 삭제' : '앞업무');
      await logout(other, w); await login(other, w, b); w.docs.length = 0; const from = Date.now();
            if (kind === '업무') await tap(tab, '이 태스크 삭제', 3000).catch((e) => { out.삭제 = String(e).slice(0, 120); });
      await until(tab, '새 문서', 'window.mark !== 1', 45_000).catch((e) => { out[`${kind} 안열림`] = String(e).slice(0, 200); });
      await Bun.sleep(4000);
      out[kind] = { 문서: docsOf(w, from), 화면: await screen(tab, 200), 단추: await tab.evaluate(`[...document.querySelectorAll('a,button')].map((e) => e.textContent.trim() || e.getAttribute('aria-label'))`), 앞: await a.rows() };
    }
    return out;
  },
  async 기다리기만(open, w) {
    const [a, b] = [await person('first'), await person('second')]; await a.addTask('앞업무');
    const { other, tab } = await signedInTab(open, w, a, '/today', '앞업무');
    await logout(other, w); await login(other, w, b); w.docs.length = 0; const from = Date.now();
    await until(tab, '새 문서', 'window.mark !== 1', 60_000); const took = Date.now() - from; await Bun.sleep(5000);
    return { 'ms': took, 문서: docsOf(w, from), 화면: await screen(tab, 60), 앞업무보임: await tab.evaluate(has('앞업무')) };
  },
  async 로그아웃없이(open, w) {
    const [a, b] = [await person('first'), await person('second')]; await a.addTask('앞업무');
    const loginTab = await open(); await loginTab.open(`${w.webOrigin}/login`); await loginTab.type('email', b.email); await loginTab.type('password', b.password);
    const tab = await open(); await tab.open(`${w.webOrigin}/login`); await tab.type('email', a.email); await tab.type('password', a.password); await tab.press('로그인'); await until(tab, '오늘', has('앞업무')); await Bun.sleep(700); await mark(tab);
    await loginTab.press('로그인'); await until(loginTab, '오늘', `location.pathname === '/today'`); await mark(loginTab); w.docs.length = 0; const from = Date.now();
    const took = await until(tab, '새 문서', 'window.mark !== 1', 60_000).then(() => Date.now() - from, () => '60초 안에 열리지 않음'); await Bun.sleep(4000);
    return { SSE수명: process.env.SSE_LIFE ?? '기본', ms: took, 문서: docsOf(w, from), 뒤탭그대로: await same(loginTab), 앞업무보임: await tab.evaluate(has('앞업무')) };
  },
  async 한꺼번에(open, w) { return together(open, w, 1); },
  async 신호가이어짐(open, w) { return together(open, w, 12); },
  async 여는중또바뀜(open, w) {
    const [a, b, c] = [await person('first'), await person('second'), await person('third')]; await c.addTask('셋째업무');
    const { other, tab } = await signedInTab(open, w, a, '/tasks/new', '새 태스크'); await tab.type('title', '앞사람 글');
    await login(other, w, b); w.docs.length = 0; w.state.docDelayMs = 2500; const from = Date.now(); await tab.press('만들기'); await Bun.sleep(1200);
    await login(other, w, c); await Bun.sleep(2200); await login(other, w, b); await Bun.sleep(600); await login(other, w, c); w.state.docDelayMs = 0; await Bun.sleep(5000);
    const count = w.docs.length; await go(tab, '/today'); await until(tab, '셋째', has('셋째업무')); await Bun.sleep(3000);
    return { 문서: docsOf(w, from), 뒤에더: w.docs.length - count, 뒤: [await b.rows(), await c.rows()], 화면: await screen(tab, 80) };
  },
  async 서로바꾸기(open, w) {
    const [a, b] = [await person('first'), await person('second')]; await a.addTask('앞업무'); await b.addTask('뒤업무');
    const { other, tab } = await signedInTab(open, w, a, '/today', '앞업무'); await other.open(`${w.webOrigin}/today`); await until(other, '오늘', has('앞업무'));
    w.docs.length = 0; const from = Date.now();
    for (let i = 0; i < 4; i++) { await login(tab, w, i % 2 ? a : b); await go(tab, i % 2 ? '/projects' : '/insights'); await Bun.sleep(400); await login(other, w, i % 2 ? b : a); await go(other, i % 2 ? '/insights' : '/projects'); await Bun.sleep(400); }
    await Bun.sleep(5000); const busy = w.docs.length; const list = docsOf(w, from); w.calls.length = 0;
    const seen = []; for (const page of [tab, other]) { await page.open(`${w.webOrigin}/settings`); await Bun.sleep(1500); seen.push(await screen(page, 100)); }
    const settled = w.docs.length; await Bun.sleep(32_000);
    return { 문서: list, 가라앉은뒤: { 연문서: settled - busy, 그뒤32초: w.docs.length - settled, 거절: tally(w.calls.filter((c) => c.status === 409)) }, seen };
  },
  async 모른채뒤사람(open, w) {
    const out: Record<string, unknown> = {};
    for (const next of ['뒤 사람', '같은 사람']) for (const path of ['/tasks/new', '/settings']) {
      const [a, b] = [await person('first'), await person('second')];
      const { other, tab } = await signedInTab(open, w, a, path, path === '/settings' ? a.email : '새 태스크');
      if (path === '/tasks/new') await tab.type('title', '앞사람 글');
      await logout(other, w); w.calls.length = 0; await later(tab); await Bun.sleep(1500);
      const known = { 화면: await screen(tab, 80), 요청: tally(w.calls) };
      await login(other, w, next === '뒤 사람' ? b : a); w.calls.length = 0; w.docs.length = 0; const from = Date.now();
      const press = await (path === '/settings' ? tab.press('모든 기기에서 로그아웃').then(() => tab.press('모두 로그아웃')) : tab.press('만들기')).then(() => '누름', (e) => String(e).slice(0, 120)); await Bun.sleep(4000);
      out[`${next} ${path}`] = { 로그아웃을안뒤: known, press, 요청: tally(w.calls), 문서: docsOf(w, from), 화면: await screen(tab, 100), 앞: await a.rows(), 뒤: await b.rows() };
    }
    return out;
  },
  async 한탭에서갈아타기(open, w) {
    const [a, b] = [await person('first'), await person('second')]; await a.addTask('앞업무'); await b.addTask('뒤업무');
    const tab = await open(); await tab.open(`${w.webOrigin}/login`); await mark(tab); w.docs.length = 0; w.calls.length = 0; const from = Date.now();
    await tab.type('email', a.email); await tab.type('password', a.password); await tab.press('로그인'); await until(tab, '앞', has('앞업무'));
    await go(tab, '/settings'); await until(tab, '설정', has(a.email)); await tab.press('로그아웃'); await Bun.sleep(400);
    await tab.evaluate(`[...document.querySelectorAll('button')].filter((b) => b.innerText.trim() === '로그아웃').at(-1).click()`); await until(tab, '로그인', `location.pathname === '/login'`);
    await tab.type('email', b.email); await tab.type('password', b.password); await tab.press('로그인'); await until(tab, '뒤', has('뒤업무')); await Bun.sleep(3000);
    return { 그대로: await same(tab), 문서: docsOf(w, from), 거절: tally(w.calls.filter((c) => c.status >= 400)), 밝힌계정: [...new Set(w.calls.map((c) => (c.account === a.tag ? '앞' : c.account === b.tag ? '뒤' : `${c.name}:${c.account}`)))] };
  },
  async 되살아난화면(open, w) {
    const [a, b] = [await person('first'), await person('second')]; await a.addTask('앞업무');
    const out: Record<string, unknown> = {};
    for (const how of ['가만히', '옮기기', '저장']) {
      const { other, tab } = await signedInTab(open, w, a, '/tasks/new', '새 태스크'); await tab.type('title', '앞사람 글');
      await tab.evaluate(`window.addEventListener('pageshow', (e) => { window.restored = e.persisted; })`);
      await tab.open(`${w.webOrigin}/settings`); await Bun.sleep(800); await logout(other, w); await login(other, w, b); w.docs.length = 0; w.calls.length = 0;
      await tab.evaluate('history.back()'); await Bun.sleep(500); const from = Date.now();
      const restored = await tab.evaluate('window.restored');
      if (how === '옮기기') await go(tab, '/today'); if (how === '저장') await tab.press('만들기');
      const took = await until(tab, '새 문서', 'window.mark !== 1', 45_000).then(() => Date.now() - from, () => '45초 안에 열리지 않음'); await Bun.sleep(3000);
      out[how] = { restored, took, 문서: docsOf(w, from), 요청: tally(w.calls.filter((c) => c.status === 409 || c.name.startsWith('/sync'))), 화면: await screen(tab, 80), 뒤: await b.rows() };
      await logout(other, w);
    }
    return out;
  },
  async 레디스멈춤(open, w) {
    const a = await person('first'); const { tab } = await signedInTab(open, w, a, '/tasks/new', '새 태스크'); await tab.type('title', '멈춘 사이 쓴 업무');
    const redis = new Bun.RedisClient(process.env.REDIS_TEST_URL); w.calls.length = 0; w.docs.length = 0;
    await redis.send('CLIENT', ['PAUSE', '1500', 'ALL']); await tab.press('만들기'); await Bun.sleep(9000);
    return { 그대로: await same(tab), 문서: w.docs.length, 요청: tally(w.calls), 앞: await a.rows(), 화면: await screen(tab, 80) };
  },
  async 서버렌더(open, w) {
    if (!w.webOrigin.includes('localhost')) return { 건너뜀: '서버가 쿠키를 받지 않는다' };
    void open; const people = [await person('first'), await person('second'), await person('third')];
    for (const [i, p] of people.entries()) { await p.addProject(`프로젝트${i}번`); await p.addTask(`업무${i}번`); }
    w.calls.length = 0; const wrong: string[] = []; let good = 0;
    await Promise.all(Array.from({ length: 90 }, async (_, i) => {
      const n = i % 3; const path = ['/projects', '/today'][i % 2] as string; const label = path === '/today' ? '업무' : '프로젝트';
      const html = await (await fetch(`${w.webOrigin}${path}`, { headers: { accept: 'text/html', cookie: `tooday_access=${people[n]?.token}` } })).text();
      const own = html.includes(`${label}${n}번`); const others = [0, 1, 2].filter((o) => o !== n && (html.includes(`프로젝트${o}번`) || html.includes(`업무${o}번`) || html.includes(people[o]?.id ?? '-')));
      if (own && others.length === 0) good += 1; else wrong.push(`${path} ${n} own=${own} others=${others}`);
    }));
    return { good, wrong: wrong.slice(0, 5), 요청: tally(w.calls) };
  },
};

const hosts = [['localhost', 'localhost'], ['app.tooday.test', 'api.tooday.test']] as const;
for (const [webHost, apiHost] of hosts) {
  if (hostsWanted === 'diff' && webHost === 'localhost') continue;
  for (const [name, scene] of Object.entries(scenes)) {
    if (only && !only.includes(name)) continue;
    const w = await world(webHost, apiHost);
    const chrome = startChrome({ origins: [w.webOrigin, w.api], hostsOnThisMachine: '*.tooday.test' });
    const result = await Promise.race([scene(() => chrome.openPage(), w), Bun.sleep(280_000).then(() => ({ 오류: '시간 넘김' }))]).catch((error) => ({ 오류: String(error) }));
    console.log(`@@ ${webHost} ${name} ${JSON.stringify(result, null, 1).replace(/\n\s*/g, ' ')}`);
    await chrome.close(); await w.stop();
  }
}
process.exit(0);
