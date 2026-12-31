import { afterAll, beforeAll, describe, test } from 'bun:test';
import { join } from 'node:path';
import { type Page, startChrome, waitFor } from '../scripts/chrome.ts';

const repo = join(import.meta.dir, '..');
const V = process.env.VARIANT ?? '?';
type Mode = 'pass' | '503' | 'hang' | 'refused';
const PATHS = ['/login', '/signup', '/', '/today', '/projects', '/settings'];
const log = (line: string) => console.log(`M|${V}|${line}`);

describe.each([
  { hosts: '다름', webHost: 'app.tooday.test', apiHost: 'api.tooday.test', base: 4100 },
  { hosts: '같음', webHost: 'localhost', apiHost: 'localhost', base: 4200 },
])('$hosts', ({ hosts, webHost, apiHost, base }) => {
  const web = `http://${webHost}:${base}`;
  const api = `http://${apiHost}:${base + 2}`;
  const stops: (() => Promise<unknown> | unknown)[] = [];
  let page: Page;
  let mode: Mode = 'pass';
  let seen: { side: string; path: string; cookies: string }[] = [];
  let gates: ReturnType<typeof Bun.serve>[] = [];

  const listen = (side: 'ssr' | 'api', port: number) =>
    Bun.serve({
      port,
      idleTimeout: 0,
      async fetch(req) {
        const url = new URL(req.url);
        const cookies = (req.headers.get('cookie') ?? '').split('; ').map((c) => c.split('=')[0]).filter(Boolean).join('+');
        seen.push({ side, path: url.pathname, cookies });
        if (mode === 'hang') await new Promise(() => {});
        if (mode === '503') return new Response('x', { status: 503 });
        return fetch(`http://localhost:${base + 3}${url.pathname}${url.search}`, {
          method: req.method,
          headers: req.headers,
          body: req.method === 'GET' || req.method === 'OPTIONS' ? undefined : await req.arrayBuffer(),
          signal: req.signal,
          redirect: 'manual',
          decompress: false,
        } as RequestInit);
      },
    });
  const openGates = () => {
    gates = [listen('api', base + 2), listen('ssr', base + 4)];
  };
  const setMode = async (next: Mode) => {
    for (const gate of gates) await gate.stop(true);
    mode = next;
    gates = [];
    if (next !== 'refused') openGates();
  };

  async function start(command: string[], cwd: string, env: Record<string, string>, readyUrl: string) {
    const server = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH ?? '', ...env }, stdout: 'ignore', stderr: 'ignore' });
    stops.push(() => {
      server.kill();
      return server.exited;
    });
    await waitFor(async () => {
      const { ok, status } = await fetch(readyUrl);
      if (!ok) throw new Error(String(status));
    });
  }

  async function get(path: string) {
    const before = seen.length;
    const at = performance.now();
    try {
      const answer = await fetch(`http://localhost:${base}${path}`, {
        redirect: 'manual',
        headers: { host: `${webHost}:${base}` },
        signal: AbortSignal.timeout(45_000),
      });
      const html = await answer.text();
      return `${answer.status} ${Math.round(performance.now() - at)}ms 로그인칸=${html.includes('name="email"')} 확인중=${html.includes('로딩 중')} SSR요청=${seen.slice(before).filter(({ side }) => side === 'ssr').length}`;
    } catch (error) {
      return `${(error as Error).name} ${Math.round(performance.now() - at)}ms`;
    }
  }

  beforeAll(async () => {
    await start(
      ['bun', '--no-env-file', 'src/index.ts'],
      join(repo, 'apps/bff'),
      {
        DATABASE_URL: process.env.PG_TEST_URL ?? '',
        REDIS_URL: process.env.REDIS_TEST_URL ?? '',
        BFF_PORT: String(base + 3),
        BFF_ALLOWED_ORIGINS: web,
      },
      `http://localhost:${base + 3}/ready`,
    );
    openGates();
    await start(
      ['node', '.output/server/index.mjs'],
      join(repo, 'apps/web'),
      { PORT: String(base), BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: `http://localhost:${base + 4}` },
      `http://localhost:${base}/robots.txt`,
    );
    const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
    stops.push(chrome.close);
    page = await chrome.openPage();
  }, 90_000);

  afterAll(async () => {
    for (const gate of gates) await gate.stop(true);
    for (const stop of stops.reverse()) await stop();
  }, 30_000);

  test('문서', async () => {
    for (const path of PATHS) await get(path);
    for (const next of ['pass', '503', 'refused'] as const) {
      await setMode(next);
      for (const path of PATHS) log(`${hosts}|문서|${next}|${path}: ${await get(path)}`);
    }
    await setMode('hang');
    const answers = await Promise.all(PATHS.map(async (path) => `${path}: ${await get(path)}`));
    for (const answer of answers) log(`${hosts}|문서|hang|${answer}`);
    await setMode('pass');
  }, 120_000);

  const settled = async (ms: number) => {
    let last = '';
    let since = performance.now();
    const until = performance.now() + ms;
    while (performance.now() < until) {
      const now = await page.evaluate('location.pathname + document.body?.innerText').catch(() => 'x');
      if (now !== last) {
        last = String(now);
        since = performance.now();
      }
      if (performance.now() - since > 1_200) return;
      await Bun.sleep(40);
    }
  };
  const short = (text: string) => JSON.stringify(text.replace(/\s+/g, ' ').slice(0, 36));
  const spinner = `document.querySelector('[aria-label="로딩 중"]') !== null`;

  async function visit(state: string, path: string, name: string) {
    const before = seen.length;
    await page.open('about:blank');
    const at = performance.now();
    await page.open(`${web}${path}`).catch(() => {});
    const opened = Math.round(performance.now() - at);
    await settled(8_000);
    const screen = await page.read();
    const calls = seen.slice(before);
    const ssr = calls.filter(({ side }) => side === 'ssr');
    log(
      `${hosts}|화면|${name}|${state} ${path} → ${screen.path} 비친것=[${screen.seen.map(short).join(' > ')}] 확인중=${await page.evaluate(spinner)} 오류=${screen.errors.length} SSR요청=${ssr.length} SSR쿠키=${[...new Set(ssr.map(({ cookies }) => cookies || '없음'))].join(',')}`,
    );
    return opened;
  }

  const post = (procedure: string, input: object) =>
    page.evaluate(`fetch('${api}/trpc/${procedure}', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(input))} }).then(({ status }) => status)`);

  test('화면', async () => {
    const account = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID() };
    for (const path of PATHS) await visit('로그인 안 함', path, '정상');
    await page.open(`${web}/login`);
    log(`${hosts}|가입 ${await post('auth.signup', { ...account, name: '하나' })}, 웹 주소에 실리는 쿠키=[${await page.cookieNames(web)}] API 주소=[${await page.cookieNames(api)}]`);
    for (const path of PATHS) await visit('로그인함', path, '정상');
    for (const path of PATHS) {
      await page.open('about:blank');
      await page.deleteCookie('tooday_access', api);
      await visit('액세스 만료', path, '정상');
    }
  }, 240_000);

  test('BFF가 답하지 못할 때의 화면', async () => {
    for (const next of ['503', 'refused', 'hang'] as const) {
      if (hosts === '같음' && next === 'hang') continue;
      for (const path of ['/login', '/projects']) {
        await setMode(next);
        const opened = page.open(`${web}${path}`).catch(() => {});
        const at = performance.now();
        await page.evaluate('1').catch(() => {});
        await Promise.race([opened, Bun.sleep(4_000)]);
        const shown = Math.round(performance.now() - at);
        await Bun.sleep(2_500);
        const now = await page.evaluate(`({ url: location.href, text: (document.body?.innerText ?? '').replace(/\\s+/g, ' ').slice(0, 70), spin: ${spinner} })`).catch((error) => String(error));
        log(`${hosts}|장애|${next}|${path}: 문서 ${shown}ms, 그 뒤 2.5초 ${JSON.stringify(now)}`);
        await setMode('pass');
        await opened;
        await page.open('about:blank');
        await page.open(`${web}${path}`);
        await settled(8_000);
        const { path: arrived, text } = await page.read();
        log(`${hosts}|장애|${next}|${path}: 돌아온 뒤 다시 열면 ${arrived} ${short(text)}`);
      }
    }
  }, 240_000);
});
