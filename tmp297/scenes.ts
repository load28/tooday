import { join } from 'node:path';
import { type Page, startChrome, waitFor } from '../scripts/chrome.ts';

const repo = join(import.meta.dir, '..');
const only = process.argv[2]?.split(',');
const id = () => crypto.randomUUID();
const newUser = (tag: string) => ({ email: `${tag}-${id()}@tooday.app`, name: tag, password: id() });
const today = new Date().toISOString().slice(0, 10);
const task = (title: string) => ({ id: id(), title, projectId: null, date: today, startAt: '09:00', durationMin: 30 });
const TITLE = `document.querySelector('input[name="title"]')?.value`;

async function world(webHost: string, apiHost: string) {
  const docs: { at: number; path: string; cut: boolean }[] = [];
  const state = { docDelayMs: 0 };
  const web = Bun.serve({
    port: 0,
    hostname: '0.0.0.0',
    idleTimeout: 60,
    async fetch(request) {
      const url = new URL(request.url);
      if (request.headers.get('accept')?.includes('text/html')) {
        const doc = { at: Date.now(), path: url.pathname, cut: false };
        docs.push(doc);
        request.signal.addEventListener('abort', () => { doc.cut = true; });
        if (state.docDelayMs) await Bun.sleep(state.docDelayMs);
      }
      const headers = new Headers(request.headers);
      headers.delete('accept-encoding');
      return fetch(`http://localhost:3100${url.pathname}${url.search}`, { headers, redirect: 'manual' });
    },
  });
  const webOrigin = `http://${webHost}:${web.port}`;
  const log = `/tmp/bff-${id()}.log`;
  const bff = Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], {
    cwd: join(repo, 'apps/bff'),
    env: { PATH: process.env.PATH, DATABASE_URL: process.env.PG_TEST_URL, REDIS_URL: process.env.REDIS_TEST_URL, BFF_PORT: '3102', BFF_ALLOWED_ORIGINS: webOrigin, BFF_LOG_FORMAT: 'json', BFF_RATE_LIMIT_SIGNUP_IP: '1000' },
    stdout: Bun.file(log),
    stderr: 'inherit',
  });
  const api = `http://${apiHost}:3102`;
  const server = Bun.spawn(['node', '.output/server/index.mjs'], {
    cwd: join(repo, 'apps/web'),
    env: { PATH: process.env.PATH, PORT: '3100', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3102' },
    stdout: 'ignore',
    stderr: 'inherit',
  });
  for (const url of ['http://localhost:3102/ready', 'http://localhost:3100/login']) await waitFor(async () => { if (!(await fetch(url)).ok) throw new Error(url); });
  return {
    webOrigin, api, docs, state,
    async rejected() {
      const lines = (await Bun.file(log).text()).split('\n').filter((line) => line.includes('"message":"request"'));
      return lines.map((line) => JSON.parse(line)).filter(({ status }) => status === 409).map(({ path }) => path.replace('/trpc/', ''));
    },
    async stop() { server.kill(); bff.kill(); await Promise.all([server.exited, bff.exited]); await web.stop(true); },
  };
}

type World = Awaited<ReturnType<typeof world>>;
const call = (page: Page, { api }: World, procedure: string, body: object) =>
  page.evaluate(`fetch('${api}/trpc/${procedure}', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.status)`);
const titles = async (page: Page, { api }: World) => {
  const text = String(await page.evaluate(`fetch('${api}/trpc/task.changes?input=${encodeURIComponent('{"cursor":0}')}', { credentials: 'include' }).then((r) => r.text())`));
  return [...text.matchAll(/"title":"([^"]+)"/g)].map(([, title]) => title);
};
const who = (page: Page, { api }: World) => page.evaluate(`fetch('${api}/trpc/auth.getCurrentUser', { credentials: 'include' }).then((r) => r.json()).then((a) => a.result?.data.user?.name ?? '없음')`);
const until = (page: Page, label: string, expression: string, ms = 60_000) => waitFor(async () => { if (!(await page.evaluate(expression))) throw new Error(`기다림: ${label} ${JSON.stringify(await page.evaluate('[location.pathname, document.body.innerText.slice(0,120)]'))}`); }, ms);
const link = (page: Page, label: string) => waitFor(() => page.evaluate(`{ const a = [...document.querySelectorAll('a, button')].find((e) => e.textContent.trim().includes('${label}')); if (!a) throw new Error('${label} 없음'); a.click(); }`));

const pending = (during: string) => async (open: () => Promise<Page>, w: World) => {
  const other = await open(); await other.open(`${w.webOrigin}/login`); await call(other, w, 'auth.signup', newUser('first'));
  const tab = await open(); await tab.open(`${w.webOrigin}/today`); await until(tab, '오늘', `document.body.innerText.includes('인사이트')`);
  await link(tab, '프로젝트'); await Bun.sleep(800); await link(tab, '오늘'); await Bun.sleep(500);
  await tab.evaluate('history.pushState({}, "", "/tasks/new"); window.dispatchEvent(new PopStateEvent("popstate", { state: {} }))');
  await until(tab, '새 업무', `!!document.querySelector('input[name="title"]')`); await tab.type('title', '앞사람이 쓴 업무');
  await tab.evaluate('window.mark = 1');
  await call(other, w, 'auth.signup', newUser('second'));
  w.docs.length = 0; w.state.docDelayMs = 6000; const from = Date.now();
  await tab.evaluate(`sessionStorage.setItem('did', '못함'); setTimeout(() => { ${during}; setTimeout(() => sessionStorage.setItem('did', JSON.stringify([window.mark, location.pathname])), 300); }, 2000)`);
  await tab.press('만들기');
  const opened = await until(tab, '새 문서', 'window.mark !== 1', 20_000).then(() => Date.now() - from, () => '열리지 않음');
  w.state.docDelayMs = 0; await Bun.sleep(2000);
  let 다시눌러 = '-';
  if (opened === '열리지 않음') {
    다시눌러 = await (Number(await tab.evaluate(`Number(location.pathname === '/tasks/new')`)) ? tab.press('만들기') : link(tab, '프로젝트')).then(() => until(tab, '다시 열림', 'window.mark !== 1', 10_000)).then(() => '새로 열림', (e) => String(e).slice(0, 150));
    await Bun.sleep(1500);
  }
  const did = await tab.evaluate(`sessionStorage.getItem('did')`);
  return { did, 다시눌러, '새 문서까지(ms)': opened, 문서: w.docs.map(({ at, path, cut }) => `${at - from} ${path}${cut ? ' 끊김' : ''}`), '409': await w.rejected(), 지금: await tab.evaluate('[location.pathname, window.mark]'), 뒤계정의업무: await titles(other, w) };
};

const scenes: Record<string, (open: () => Promise<Page>, w: World) => Promise<object>> = {
  async 늦은문서(open, w) {
    const first = newUser('first');
    const other = await open(); await other.open(`${w.webOrigin}/login`);
    await call(other, w, 'auth.signup', first);
    const native = { 'content-type': 'application/json', 'X-Client': 'native' };
    const { result } = await (await fetch('http://localhost:3102/trpc/auth.login', { method: 'POST', headers: native, body: JSON.stringify({ email: first.email, password: first.password }) })).json();
    const phone = () => fetch('http://localhost:3102/trpc/task.create', { method: 'POST', headers: { ...native, Authorization: `Bearer ${result.data.accessToken}` }, body: JSON.stringify(task('앞사람이 휴대폰에서 더한 업무')) }).then((r) => r.status);
    const tab = await open(); await tab.open(`${w.webOrigin}/today`); await until(tab, '오늘', `document.body.innerText.includes('인사이트')`);
    await link(tab, '프로젝트'); await Bun.sleep(1500);
    await tab.evaluate('window.mark = 1');
    await call(other, w, 'auth.signup', newUser('second'));
    w.docs.length = 0; w.state.docDelayMs = 12_000;
    const from = Date.now();
    const added = await phone();
    const 실패: string[] = [];
    await until(tab, '새 문서', 'window.mark !== 1', 60_000).catch((e) => 실패.push(String(e)));
    const took = Date.now() - from;
    w.state.docDelayMs = 0;
    await Bun.sleep(3000);
    return { added, '새 문서까지(ms)': took, '문서 요청': w.docs.map(({ at, cut }) => `${at - from}${cut ? ' 끊김' : ''}`), '409': await w.rejected(), 실패 };
  },
  async 뒤로가기(open, w) {
    const other = await open(); await other.open(`${w.webOrigin}/login`);
    await call(other, w, 'auth.signup', newUser('first'));
    const tab = await open(); await tab.open(`${w.webOrigin}/tasks/new`); await tab.type('title', '앞사람이 쓴 업무');
    await tab.evaluate(`window.mark = 1; window.addEventListener('pageshow', (e) => { window.restored = e.persisted; })`);
    await tab.open(`${w.webOrigin}/settings`); await Bun.sleep(800);
    await call(other, w, 'auth.logout', {}); await call(other, w, 'auth.signup', newUser('second'));
    w.docs.length = 0;
    await tab.evaluate('history.back()'); await Bun.sleep(1500);
    const back = await tab.evaluate(`({ 얼린것그대로: window.mark === 1, persisted: window.restored, 제목: ${TITLE}, path: location.pathname })`);
    const pressed = await tab.press('만들기').then(() => '누름', (e) => String(e).slice(0, 90)); await Bun.sleep(4000);
    return { back, pressed, 뒤계정의업무: await titles(other, w), 뒤: await tab.evaluate(`({ mark: window.mark, 제목: ${TITLE}, path: location.pathname })`), 문서: w.docs.map(({ path }) => path), '409': await w.rejected(), 누구: await who(other, w) };
  },
  async 같은사람(open, w) {
    const me = newUser('first');
    const other = await open(); await other.open(`${w.webOrigin}/login`); await call(other, w, 'auth.signup', me);
    const tab = await open(); await tab.open(`${w.webOrigin}/tasks/new`); await tab.type('title', '이어서 쓴 업무'); await tab.evaluate('window.mark = 1');
    await call(other, w, 'auth.logout', {}); await call(other, w, 'auth.login', { email: me.email, password: me.password });
    w.docs.length = 0; await tab.press('만들기'); await Bun.sleep(3000);
    return { 업무: await titles(other, w), 그대로: await tab.evaluate('window.mark === 1'), 문서: w.docs.length, '409': await w.rejected(), path: await tab.evaluate('location.pathname') };
  },
  async 들어오기(open, w) {
    const out: Record<string, unknown> = {};
    const me = newUser('first');
    for (const [path, label] of [['/signup', '가입하기'], ['/login', '로그인']] as const) {
      const tab = await open(); await tab.open(`${w.webOrigin}/login`); await call(tab, w, 'auth.logout', {});
      await tab.open(`${w.webOrigin}${path}`);
      if (path === '/signup') await tab.type('name', me.name);
      await tab.type('email', me.email); await tab.type('password', me.password);
      await tab.evaluate('window.mark = 1'); w.docs.length = 0; await tab.press(label);
      await until(tab, '오늘 화면', `location.pathname === '/today' && document.body.innerText.includes('인사이트')`); await Bun.sleep(2500);
      out[path] = { 그대로: await tab.evaluate('window.mark === 1'), 문서: w.docs.length, '409': (await w.rejected()).length };
    }
    return out;
  },
  여는중_앱안에서옮김: pending(`history.pushState({}, '', '/projects'); window.dispatchEvent(new PopStateEvent('popstate', { state: {} }))`),
  여는중_뒤로: pending('history.back()'),
  여는중_멈춤: pending('window.stop()'),
  async 상세(open, w) {
    const other = await open(); await other.open(`${w.webOrigin}/login`); await call(other, w, 'auth.signup', newUser('first'));
    const tasks = [task('앞 업무 하나'), task('앞 업무 둘')]; const projects = ['앞 프로젝트 하나', '앞 프로젝트 둘'].map((name) => ({ id: id(), name, color: 'blue' }));
    for (const each of tasks) await call(other, w, 'task.create', each);
    for (const each of projects) await call(other, w, 'task.createProject', each);
    const out: Record<string, unknown> = {};
    const tabs: { name: string; tab: Page }[] = [];
    for (const [name, paths, shows] of [['업무', tasks.map((t) => `/tasks/${t.id}`), '앞 업무'], ['프로젝트', projects.map((p) => `/projects/${p.id}`), '앞 프로젝트']] as const) {
      const tab = await open();
      for (const path of paths) { await tab.open(`${w.webOrigin}${path}`); await until(tab, name, `(document.body.innerText + [...document.querySelectorAll('input,textarea')].map((e) => e.value).join()).includes('${shows}')`); await Bun.sleep(700); }
      await tab.evaluate('window.mark = 1'); tabs.push({ name, tab });
    }
    const look = (tab: Page) => tab.evaluate(`[location.pathname.replace(/[0-9a-f-]{36}/, ':id'), window.mark ?? '새 문서', document.body.innerText.replace(/\\s+/g, ' ').slice(0, 60)]`);
    await call(other, w, 'auth.logout', {}); await call(other, w, 'auth.signup', newUser('second'));
    const from = Date.now(); w.docs.length = 0;
    for (const { name, tab } of tabs) {
      await until(tab, '새로 열림', `window.mark !== 1 && document.body.innerText.length > 5`, 45_000);
      const at = Date.now() - from; await Bun.sleep(1500);
      out[name] = { 'ms': at, 열린뒤: await look(tab) };
    }
    out['문서'] = w.docs.map(({ path }) => path.replace(/[0-9a-f-]{36}/, ':id')); w.docs.length = 0;
    for (const { name, tab } of tabs) { await tab.evaluate('history.back()'); await Bun.sleep(2500); (out[name] as Record<string, unknown>)['뒤로'] = await look(tab); }
    await Bun.sleep(32_000);
    for (const { name, tab } of tabs) (out[name] as Record<string, unknown>)['뒤로 32초 뒤'] = await look(tab);
    out['뒤로의 문서'] = w.docs.map(({ path }) => path.replace(/[0-9a-f-]{36}/, ':id'));
    return out;
  },
  async 첫화면에서(open, w) {
    const tab = await open(); await tab.open(`${w.webOrigin}/login`); await call(tab, w, 'auth.signup', newUser('first'));
    await tab.open(`${w.webOrigin}/today`); await until(tab, '오늘', `document.body.innerText.includes('인사이트')`);
    const out: Record<string, unknown> = {};
    for (const at of ['/', '/#x', '/?q=1']) {
      await tab.evaluate(`History.prototype.replaceState.call(history, history.state, '', '${at}'); window.mark = 1`); w.docs.length = 0;
      await tab.evaluate(`setTimeout(() => location.replace('/'), 50)`); await Bun.sleep(1500);
      out[at] = { 새문서: await tab.evaluate('window.mark !== 1'), 문서: w.docs.map(({ path }) => path), path: await tab.evaluate('location.pathname + location.hash') };
    }
    return out;
  },
  async 모든기기(open, w) {
    const second = newUser('second');
    const other = await open(); await other.open(`${w.webOrigin}/login`); await call(other, w, 'auth.signup', newUser('first'));
    const tab = await open(); await tab.open(`${w.webOrigin}/settings`); await until(tab, '설정', `document.body.innerText.includes('first-')`); await tab.evaluate('window.mark = 1');
    await call(other, w, 'auth.logout', {}); await call(other, w, 'auth.signup', second); w.docs.length = 0;
    await tab.press('모든 기기에서 로그아웃'); await tab.press('모두 로그아웃');
    await until(tab, '새 계정의 첫 화면', `window.mark !== 1 && location.pathname === '/today' && document.body.innerText.includes('인사이트')`); await Bun.sleep(2500);
    return { path: await tab.evaluate('location.pathname'), 뒤계정: await who(other, w), 문서: w.docs.length, '409': await w.rejected() };
  },
};

for (const [webHost, apiHost] of [['localhost', 'localhost'], ['app.tooday.test', 'api.tooday.test']] as const) {
  for (const [name, scene] of Object.entries(scenes)) {
    if (only && !only.includes(name)) continue;
    const w = await world(webHost, apiHost);
    const chrome = startChrome({ origins: [w.webOrigin, w.api], hostsOnThisMachine: '*.tooday.test' });
    const result = await scene(() => chrome.openPage(), w).catch((error) => ({ 오류: String(error) }));
    console.log(webHost, name, JSON.stringify(result, null, 1).replace(/\n\s*/g, ' '));
    await chrome.close();
    await w.stop();
  }
}
process.exit(0);
