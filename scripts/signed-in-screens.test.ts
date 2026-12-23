import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { type Page, startChrome, waitFor } from './chrome.ts';

const repo = join(import.meta.dir, '..');
const WEB_PORT = 3000;
const BFF_PORT = 3002;
const ACCESS_COOKIE = 'tooday_access';

interface Server {
  command: string[];
  cwd: string;
  env: Record<string, string>;
  readyUrl: string;
}

beforeAll(async () => {
  const build = Bun.spawn(['bun', 'run', 'build'], {
    cwd: join(repo, 'apps/web'),
    env: { ...process.env, NODE_ENV: 'production' },
    stdout: 'ignore',
    stderr: 'inherit',
  });
  expect(await build.exited).toBe(0);
}, 120_000);

describe.each([
  { hosts: '같을 때', webHost: 'localhost', apiHost: 'localhost', serverSeesCookies: true },
  { hosts: '다를 때(운영)', webHost: 'app.tooday.test', apiHost: 'api.tooday.test', serverSeesCookies: false },
])('웹과 API의 호스트가 $hosts, 화면을 새로 열면', ({ webHost, apiHost, serverSeesCookies }) => {
  const web = `http://${webHost}:${WEB_PORT}`;
  const api = `http://${apiHost}:${BFF_PORT}`;
  const stops: (() => Promise<unknown>)[] = [];
  let page: Page;

  async function start({ command, cwd, env, readyUrl }: Server) {
    const server = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH, ...env }, stdout: 'ignore', stderr: 'inherit' });
    stops.push(() => {
      server.kill();
      return server.exited;
    });
    const stopped = server.exited.then((code) => {
      throw new Error(`${readyUrl}: 서버가 켜지기 전에 끝났다(종료 코드 ${code})`);
    });
    const ready = waitFor(async () => {
      const { ok, status } = await fetch(readyUrl);
      if (!ok) throw new Error(`${readyUrl}: ${status}`);
    });
    await Promise.race([ready, stopped]);
  }

  const callApi = (procedure: string, input: object) =>
    page.evaluate(`fetch('${api}/trpc/${procedure}', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: '${JSON.stringify(input)}',
    }).then(({ status }) => status)`);

  async function openAndRead(path: string, text: string) {
    await page.open(`${web}${path}`);
    return waitFor(async () => {
      const screen = await page.read();
      if (!screen.text.includes(text)) throw new Error(`${path}에 "${text}"가 보이지 않는다: ${JSON.stringify(screen)}`);
      return screen;
    });
  }

  beforeAll(async () => {
    await start({
      command: ['bun', 'src/index.ts'],
      cwd: join(repo, 'apps/bff'),
      env: {
        DATABASE_URL: process.env.PG_TEST_URL ?? '',
        REDIS_URL: process.env.REDIS_TEST_URL ?? '',
        BFF_PORT: String(BFF_PORT),
        BFF_ALLOWED_ORIGINS: web,
      },
      readyUrl: `http://localhost:${BFF_PORT}/ready`,
    });
    await start({
      command: ['node', '.output/server/index.mjs'],
      cwd: join(repo, 'apps/web'),
      env: { PORT: String(WEB_PORT), BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: `http://localhost:${BFF_PORT}` },
      readyUrl: `http://localhost:${WEB_PORT}/login`,
    });
    const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
    stops.push(chrome.close);
    page = await chrome.openPage();
  }, 90_000);

  afterAll(async () => {
    for (const stop of stops.reverse()) await stop();
  }, 30_000);

  test.each(['/', '/projects'])(
    '로그인하지 않은 사람은 %s에서 로그인 화면으로 가고, 그사이 앱 화면이 비치지 않는다',
    async (path) => {
      const screen = await openAndRead(path, '가입하기');
      expect(screen).toMatchObject({ path: '/login', errors: [] });
      expect(screen.seen.join()).not.toContain('인사이트');
    },
    30_000,
  );

  describe('로그인한 사람은', () => {
    beforeAll(async () => {
      await openAndRead('/login', '가입하기');
      const email = `${crypto.randomUUID()}@tooday.app`;
      expect(await callApi('auth.signup', { email, name: '하나', password: crypto.randomUUID() })).toBe(200);
    }, 30_000);

    test.each([
      { path: '/', arrives: '/today', accessExpired: false },
      { path: '/projects', arrives: '/projects', accessExpired: false },
      { path: '/', arrives: '/today', accessExpired: true },
      { path: '/projects', arrives: '/projects', accessExpired: true },
    ])(
      '열던 화면에 남고, 그사이 로그인 화면이 비치지 않는다: $path (액세스 만료: $accessExpired)',
      async ({ path, arrives, accessExpired }) => {
        if (accessExpired) await page.deleteCookie(ACCESS_COOKIE, api);
        const screen = await openAndRead(path, '인사이트');
        expect(screen).toMatchObject({ path: arrives, errors: [] });
        expect(screen.seen.join()).not.toContain('가입하기');
      },
      30_000,
    );

    test.each([
      { path: '/', arrives: '/today' },
      { path: '/projects', arrives: '/projects' },
    ])(
      `서버는 ${serverSeesCookies ? '쿠키를 받아 화면을' : '쿠키를 받지 못해 확인 중 표시만'} 그려 보낸다: $path`,
      async ({ path, arrives }) => {
        const sent = await page.evaluate(`fetch('${path}').then(async (answer) => {
          const html = await answer.text();
          return {
            path: new URL(answer.url).pathname,
            screen: html.includes('인사이트'),
            checking: html.includes('aria-label="로딩 중"'),
          };
        })`);
        expect(sent).toEqual({
          path: serverSeesCookies ? arrives : path,
          screen: serverSeesCookies,
          checking: !serverSeesCookies,
        });
      },
    );

    test('모든 기기에서 로그아웃하면 다시 로그인 화면으로 간다', async () => {
      await openAndRead('/projects', '인사이트');
      expect(await callApi('auth.logoutAll', {})).toBe(200);
      expect(await openAndRead('/projects', '가입하기')).toMatchObject({ path: '/login', errors: [] });
    }, 60_000);
  });
});
