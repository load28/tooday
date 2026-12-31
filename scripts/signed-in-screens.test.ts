import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { RedisClient } from 'bun';
import { RELOAD_ON_MISSING_ENTRY_SCRIPT } from '../apps/web/src/app/reload-on-missing-entry.ts';
import { RESTORED_DOCUMENT_SCRIPT } from '../apps/web/src/app/restored-document.ts';
import { type Page, type ScreenRecord, startChrome, waitFor } from './chrome.ts';

const repo = join(import.meta.dir, '..');
const ACCESS_COOKIE = 'tooday_access';
const REFRESH_COOKIE = 'tooday_refresh';
const NOTHING_LISTENS = 'http://localhost:1';
const SOONER_THAN_BFCACHE_CLOSES_REQUESTS_MS = 2_000;
const LONGER_THAN_A_REOPEN_MS = 1_000;

interface Server {
  command: string[];
  cwd: string;
  env: Record<string, string>;
  readyUrl: string;
}

function freePorts() {
  const holdPort = () => Bun.listen({ hostname: '0.0.0.0', port: 0, socket: { data() {} } });
  const holders = { web: holdPort(), bff: holdPort() };
  const ports = { web: holders.web.port, bff: holders.bff.port };
  holders.web.stop();
  holders.bff.stop();
  return ports;
}

const redis = new RedisClient(process.env.REDIS_TEST_URL);
afterAll(() => redis.close());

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
  const stops: (() => Promise<unknown>)[] = [];
  let web: string;
  let api: string;
  let apiOnThisMachine: string;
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

  const writeApi = (procedure: string, input: object) =>
    `fetch('${api}/trpc/${procedure}', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: '${JSON.stringify(input)}',
    }).then(({ status }) => status)`;

  const callApi = (procedure: string, input: object) => page.evaluate(writeApi(procedure, input));

  const readApi = (procedure: string, input: object) =>
    `fetch('${api}/trpc/${procedure}?input=${encodeURIComponent(JSON.stringify(input))}', { credentials: 'include' })
      .then((answer) => answer.json())`;

  async function logOutEverywhereFromAnotherDevice(account: { email: string; password: string }) {
    const send = (procedure: string, input: object, headers: Record<string, string>) =>
      fetch(`${apiOnThisMachine}/trpc/${procedure}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-client': 'native', ...headers },
        body: JSON.stringify(input),
      });
    const login = await send('auth.login', account, {});
    const { result } = (await login.json()) as { result: { data: { accessToken: string } } };
    const { status } = await send('auth.logoutAll', {}, { authorization: `Bearer ${result.data.accessToken}` });
    expect(status).toBe(200);
  }

  const cacheControlOf = (address: string) =>
    page.evaluate(`fetch(${address}).then(({ headers }) => headers.get('cache-control'))`);

  const databaseFilesIn = (path: string) =>
    page.evaluate(`(async () => {
      const html = await (await fetch('${path}')).text();
      const files = [...new Set(html.match(/\\/assets\\/[\\w.-]+\\.js/g))];
      const sources = await Promise.all(files.map(async (file) => (await fetch(file)).text()));
      return files.filter((_, index) => sources[index].includes('TanStackDBError'));
    })()`) as Promise<string[]>;

  const readWhen = (expected: string, holds: (screen: ScreenRecord) => boolean) =>
    waitFor(async () => {
      const screen = await page.read();
      if (!holds(screen)) throw new Error(`${expected}: 그렇지 않다. ${JSON.stringify(screen)}`);
      return screen;
    });

  async function openAndRead(path: string, text: string) {
    await page.open(`${web}${path}`);
    return readWhen(`${path}에 "${text}"가 보인다`, (screen) => screen.text.includes(text));
  }

  async function openAndReadFromApi(path: string, text: string) {
    await openAndRead(path, text);
    await waitFor(async () => {
      const answered = `performance.getEntriesByType('resource').some(({ name }) => name.startsWith('${api}/trpc/'))`;
      if (!(await page.evaluate(answered))) throw new Error(`${path}: 화면이 아직 API의 답을 받지 않았다`);
    });
  }

  async function expireAccess() {
    await page.open('about:blank');
    await page.deleteCookie(ACCESS_COOKIE, api);
    expect(await page.cookieNames(api)).toEqual([REFRESH_COOKIE]);
  }

  beforeAll(async () => {
    const ports = freePorts();
    web = `http://${webHost}:${ports.web}`;
    api = `http://${apiHost}:${ports.bff}`;
    apiOnThisMachine = `http://localhost:${ports.bff}`;
    await start({
      command: ['bun', '--no-env-file', 'src/index.ts'],
      cwd: join(repo, 'apps/bff'),
      env: {
        DATABASE_URL: process.env.PG_TEST_URL ?? '',
        REDIS_URL: process.env.REDIS_TEST_URL ?? '',
        BFF_PORT: String(ports.bff),
        BFF_ALLOWED_ORIGINS: web,
      },
      readyUrl: `${apiOnThisMachine}/ready`,
    });
    await start({
      command: ['node', '.output/server/index.mjs'],
      cwd: join(repo, 'apps/web'),
      env: {
        PORT: String(ports.web),
        BFF_PUBLIC_URL: api,
        BFF_INTERNAL_URL: serverSeesCookies ? apiOnThisMachine : NOTHING_LISTENS,
      },
      readyUrl: `http://localhost:${ports.web}/login`,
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

  test.each(['/login', '/', '/no-such-page'])('문서는 저장하지 않게 한다: %s', async (path) => {
    await openAndRead('/login', '가입하기');
    expect(await cacheControlOf(`'${path}'`)).toBe('no-store');
  });

  test('정적 파일은 저장하게 한다', async () => {
    await openAndRead('/login', '가입하기');
    const hashedFile = "performance.getEntriesByType('resource').find(({ name }) => name.includes('/assets/')).name";
    expect(await cacheControlOf(hashedFile)).toBe('public, max-age=31536000, immutable');
    expect(await cacheControlOf("'/robots.txt'")).not.toBe('no-store');
  });

  test('업무 데이터의 코드는 앱 화면의 문서와 함께 받고, 로그인 화면에서는 화면이 그려진 뒤에 받는다 (T354)', async () => {
    await openAndRead('/login', '가입하기');
    expect(await databaseFilesIn('/login')).toEqual([]);
    expect(await databaseFilesIn('/signup')).toEqual([]);
    const files = await databaseFilesIn('/today');
    expect(files).toHaveLength(1);

    await openAndRead('/login', '가입하기');
    const received = `performance.getEntriesByType('resource').some(({ name }) => name.endsWith('${files[0]}'))`;
    await waitFor(async () => expect(await page.evaluate(received)).toBe(true));
  }, 30_000);

  test('문서를 다시 읽는 두 스크립트는 화면보다 먼저 온다', async () => {
    await openAndRead('/login', '가입하기');
    const html = String(await page.evaluate("fetch('/login').then((answer) => answer.text())"));
    const beforeScreen = html.slice(0, html.indexOf('<body'));
    expect(beforeScreen).toContain(RESTORED_DOCUMENT_SCRIPT);
    expect(beforeScreen).toContain(RELOAD_ON_MISSING_ENTRY_SCRIPT);
  });

  test('진입 스크립트를 받지 못하면 문서를 한 번만 새로 열고, 받을 수 있게 된 뒤 새로 열면 입력을 받는다 (T368)', async () => {
    await openAndRead('/login', '가입하기');
    const entry = String(await page.evaluate(`document.querySelector('script[type="module"][src]').getAttribute('src')`));
    await page.whileBlocked([entry], async () => {
      await page.evaluate("{ setTimeout(() => location.assign('/signup')); }");
      const reopened = `location.pathname === '/signup' && document.readyState === 'complete'
        && performance.getEntriesByType('navigation')[0].type === 'reload'`;
      await waitFor(async () => expect(await page.evaluate(reopened)).toBe(true));
      const reopenedAt = await page.evaluate('performance.timeOrigin');
      await Bun.sleep(LONGER_THAN_A_REOPEN_MS);
      expect(await page.evaluate('performance.timeOrigin')).toBe(reopenedAt);
    });
    await page.open(`${web}/signup`);
    await page.type('email', 'hana@tooday.app');
    expect(await page.read()).toMatchObject({ path: '/signup', errors: [] });
  }, 30_000);

  test('브라우저가 되살린 문서는 가려진 채 새 문서로 바뀐다', async () => {
    await openAndRead('/login', '가입하기');
    const openedAt = await page.evaluate('performance.timeOrigin');
    await page.evaluate("addEventListener('pageshow', () => { sessionStorage.shownOnReturn = document.body.innerText; })");
    await page.open('about:blank');
    await page.back();
    await waitFor(async () => {
      const { path, text } = await page.read();
      if (path !== '/login' || !text.includes('가입하기')) throw new Error(`로그인 화면이 아직 보이지 않는다: ${path} ${text}`);
      if ((await page.evaluate('performance.timeOrigin')) === openedAt) throw new Error('새 문서로 바뀌지 않았다');
    });
    expect(await page.evaluate('sessionStorage.shownOnReturn')).toBe('');
    expect(await page.read()).toMatchObject({ errors: [] });
  }, 30_000);

  describe('로그인한 사람은', () => {
    const account = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID() };

    beforeAll(async () => {
      await openAndRead('/login', '가입하기');
      expect(await callApi('auth.signup', { ...account, name: '하나' })).toBe(200);
    }, 30_000);

    test.each([
      { path: '/', arrives: '/today', accessExpired: false },
      { path: '/projects', arrives: '/projects', accessExpired: false },
      { path: '/', arrives: '/today', accessExpired: true },
      { path: '/projects', arrives: '/projects', accessExpired: true },
    ])(
      '열던 화면에 남고, 그사이 로그인 화면이 비치지 않는다: $path (액세스 만료: $accessExpired)',
      async ({ path, arrives, accessExpired }) => {
        if (accessExpired) await expireAccess();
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

    describe('오늘은 브라우저의 날짜다 (T358)', () => {
      const WEST = 'Etc/GMT+12';
      const EAST = 'Etc/GMT-14';
      const todayIn = (timeZone: string) => {
        const parts = new Intl.DateTimeFormat('ko', { timeZone, month: 'numeric', day: 'numeric' }).formatToParts(new Date());
        const [month, day] = ['month', 'day'].map((type) => parts.find((part) => part.type === type)?.value);
        return `오늘 · ${month}월 ${day}일`;
      };

      afterAll(() => page.setTimeZone(''));

      test.each(['/today', '/insights'])('서버는 날짜를 정하지 않고 문서를 보낸다: %s', async (path) => {
        const sent = await page.evaluate(`fetch('${path}').then(async (answer) => ({
          status: answer.status,
          dates: (await answer.text()).match(/오늘 · |\\d{4}-\\d\\d-\\d\\d/g),
        }))`);
        expect(sent).toEqual({ status: 200, dates: null });
      });

      test.each([
        { here: WEST, there: EAST },
        { here: EAST, there: WEST },
      ])(
        '서버와 다른 시간대에서 열어도 처음부터 그 날짜만 보인다: $here',
        async ({ here, there }) => {
          await page.setTimeZone(here);
          const screen = await openAndRead('/today', todayIn(here));
          expect(screen.seen.join()).not.toContain(todayIn(there));
          expect(screen.errors).toEqual([]);
        },
        30_000,
      );

      test('열어 둔 사이 날짜가 바뀌면, 화면이 비거나 문서를 새로 열지 않고 새 날의 화면이 된다', async () => {
        await page.setTimeZone(WEST);
        await openAndRead('/today', todayIn(WEST));
        const openedAt = await page.evaluate('performance.timeOrigin');
        const { seen: seenBefore } = await page.read();
        await page.setTimeZone(EAST);
        await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))");
        const screen = await readWhen('새 날의 화면이 된다', ({ text }) => text.includes(todayIn(EAST)));
        expect(screen.errors).toEqual([]);
        expect(screen.seen.slice(seenBefore.length).filter((text) => !text.includes('오늘 · '))).toEqual([]);
        expect(await page.evaluate('performance.timeOrigin')).toBe(openedAt);
      }, 30_000);
    });

    test('다른 탭이 계정을 바꾸면 앞 계정의 화면에서 한 저장은 새 계정에 남지 않고, 그 탭은 새 계정의 첫 화면으로 다시 열린다', async () => {
      expect(await callApi('auth.login', account)).toBe(200);
      await openAndRead('/tasks/new', '새 태스크');
      const other = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '둘' };
      await page.type('title', '앞사람이 쓴 업무');
      expect(await page.press('만들기', { rightAfter: writeApi('auth.signup', other) })).toBe(200);
      const reopened = await readWhen(
        '첫 화면이 새로 열린다',
        ({ path, text }) => path === '/today' && text.includes('인사이트'),
      );
      expect(reopened.seen.join()).not.toContain('만들기');

      expect(await page.evaluate(readApi('task.changes', { cursor: 0 }))).toMatchObject({ result: { data: { tasks: [] } } });
      await openAndRead('/settings', other.email);
    }, 60_000);

    test('확인 시트를 연 Enter를 떼지 않고 누르고 있어도 확인까지 눌리지 않는다 (T383)', async () => {
      expect(await callApi('auth.login', account)).toBe(200);
      await openAndRead('/settings', account.email);
      await page.evaluate(`{
        window.heard = { clicks: 0, heldEnters: 0 };
        addEventListener('click', () => { window.heard.clicks += 1; }, true);
        addEventListener('keydown', ({ key, repeat }) => { if (key === 'Enter' && repeat) window.heard.heldEnters += 1; }, true);
      }`);
      const sheetTakesFocus = () =>
        waitFor(async () => expect(await page.evaluate('document.activeElement.innerText')).toBe('모두 로그아웃'));
      await page.focusButton('모든 기기에서 로그아웃');
      await page.holdEnter({ repeats: 5, whenPressed: sheetTakesFocus });
      expect(await page.evaluate('window.heard')).toEqual({ clicks: 1, heldEnters: 5 });
      expect(await page.read()).toMatchObject({ path: '/settings', errors: [] });
    }, 60_000);

    test('글자 칸에서 Enter를 누르고 있어도 폼은 한 번만 제출된다 (T389)', async () => {
      expect(await callApi('auth.login', account)).toBe(200);
      await openAndRead('/settings', account.email);
      await page.press('비밀번호 변경');
      await page.type('current-password', 'not-the-password');
      await page.type('new-password', 'another-long-password');
      await page.evaluate(`{
        window.heard = { submits: 0, heldEnters: 0 };
        addEventListener('submit', () => { window.heard.submits += 1; }, true);
        addEventListener('keydown', ({ key, repeat }) => { if (key === 'Enter' && repeat) window.heard.heldEnters += 1; }, true);
      }`);
      await page.focusInput('current-password');
      const refused = () => readWhen('틀린 비밀번호라고 답한다', ({ text }) => text.includes('비밀번호가 올바르지 않아요'));
      await page.holdEnter({ repeats: 5, whenPressed: refused });
      expect(await page.evaluate('window.heard')).toEqual({ submits: 1, heldEnters: 5 });
    }, 60_000);

    test('모든 기기에서 로그아웃하면 다시 로그인 화면으로 간다', async () => {
      await openAndRead('/projects', '인사이트');
      expect(await callApi('auth.logoutAll', {})).toBe(200);
      expect(await openAndRead('/projects', '가입하기')).toMatchObject({ path: '/login', errors: [] });
    }, 60_000);

    test('업무 데이터의 코드를 받지 못하면 로그인 화면은 쓰던 글을 두고, 로그인한 뒤에 문서를 새로 연다 (T354)', async () => {
      expect(await callApi('auth.logout', {})).toBe(200);
      await openAndRead('/login', '가입하기');
      await page.whileBlocked(await databaseFilesIn('/today'), async () => {
        await openAndRead('/login', '가입하기');
        const openedAt = await page.evaluate('performance.timeOrigin');
        await page.type('email', account.email);
        await page.type('password', account.password);
        expect(await page.evaluate('performance.timeOrigin')).toBe(openedAt);
        await page.press('로그인');
        await waitFor(async () => expect(await page.evaluate('performance.timeOrigin')).not.toBe(openedAt));
      });
      expect(await openAndRead('/today', '인사이트')).toMatchObject({ errors: [] });
    }, 60_000);

    test('업무 데이터의 코드를 끝내 받지 못하면 빈 화면이 아니라 오류 화면이 뜨고, 받을 수 있게 된 뒤 새로 열면 회복한다 (T354)', async () => {
      expect(await callApi('auth.login', account)).toBe(200);
      await openAndRead('/today', '인사이트');
      await page.whileBlocked(await databaseFilesIn('/today'), async () => {
        await openAndRead('/today', 'Something went wrong');
      });
      expect(await openAndRead('/today', '인사이트')).toMatchObject({ errors: [] });
    }, 60_000);

    async function goBackToLogin() {
      await page.back();
      return readWhen('로그인 화면이 열린다', ({ path, text }) => path === '/login' && text.includes('가입하기'));
    }

    test('로그아웃하고 다른 곳으로 간 뒤 뒤로 가면 앞 사용자의 화면이 비치지 않고 로그인 화면이 열린다', async () => {
      expect(await callApi('auth.login', account)).toBe(200);
      await openAndRead('/settings', account.email);
      expect(await callApi('auth.logout', {})).toBe(200);
      await page.open('about:blank');
      expect((await goBackToLogin()).seen.join()).not.toContain(account.email);
    }, 60_000);

    test('다른 곳에 가 있는 사이 다른 기기가 모두 로그아웃해도 뒤로 가면 같다', async () => {
      expect(await callApi('auth.login', account)).toBe(200);
      await openAndReadFromApi('/projects', '인사이트');
      await page.open('about:blank');
      await logOutEverywhereFromAnotherDevice(account);
      expect((await goBackToLogin()).seen.join()).not.toContain('인사이트');
    }, 60_000);

    test('다른 곳으로 떠난 화면은 SSE 자리를 바로 내놓는다', async () => {
      expect(await callApi('auth.login', account)).toBe(200);
      const { result } = (await page.evaluate(readApi('auth.getCurrentUser', {}))) as {
        result: { data: { user: { id: string } } };
      };
      const expectSeats = (count: number, timeoutMs?: number) =>
        waitFor(async () => expect(await redis.zcard(`sse:${result.data.user.id}`)).toBe(count), timeoutMs);
      await openAndReadFromApi('/projects', '인사이트');
      await expectSeats(1);
      await page.open('about:blank');
      await expectSeats(0, SOONER_THAN_BFCACHE_CLOSES_REQUESTS_MS);
    }, 60_000);

    test('앱 안에서 옮겼다가 뒤로 가면 문서를 새로 열지 않는다', async () => {
      await openAndRead('/projects', '인사이트');
      await page.press('인사이트');
      await readWhen('인사이트가 열린다', ({ path }) => path === '/insights');
      const openedAt = await page.evaluate('performance.timeOrigin');
      await page.back();
      await readWhen('프로젝트로 돌아온다', ({ path }) => path === '/projects');
      expect(await page.evaluate('performance.timeOrigin')).toBe(openedAt);
    }, 60_000);

    test('프로젝트의 업무가 많으면 화면 밖의 줄은 그리지 않되, 이름을 갖고 높이는 글자 크기를 키워도 보이는 줄과 같다 (T384)', async () => {
      const projectId = crypto.randomUUID();
      expect(await callApi('task.createProject', { id: projectId, name: '긴 목록', color: 'blue' })).toBe(200);
      const longerThanTheScreen = '긴 제목 '.repeat(30).trim();
      const create = (_: unknown, index: number) =>
        callApi('task.create', {
          title: `업무 ${index} ${longerThanTheScreen}`,
          projectId,
          date: '2026-01-01',
          startAt: '09:00',
          durationMin: 30,
        });
      await Promise.all(Array.from({ length: 200 }, create));
      await openAndRead(`/projects/${projectId}`, '업무');
      const readRows = () =>
        page.evaluate(`
          [...document.querySelectorAll('main button')]
            .filter(({ textContent }) => textContent.startsWith('업무 '))
            .map((row) => ({
              drawn: row.firstElementChild.checkVisibility({ contentVisibilityAuto: true }),
              height: row.offsetHeight,
              name: row.getAttribute('aria-label'),
              text: [...row.querySelectorAll('span')].map(({ textContent }) => textContent).filter(Boolean).join(' '),
            }))
        `) as Promise<{ drawn: boolean; height: number; name: string; text: string }[]>;
      const rows = await readRows();
      expect(rows).toHaveLength(200);
      expect([rows[0]?.drawn, rows.at(-1)?.drawn]).toEqual([true, false]);
      expect(rows.map(({ name }) => name)).toEqual(rows.map(({ text }) => text));
      const heightsOf = (read: typeof rows) => [...new Set(read.map(({ height }) => height))];
      expect(heightsOf(rows)).toEqual([48]);
      await page.evaluate("document.documentElement.style.fontSize = '24px'");
      expect(heightsOf(await readRows())).toEqual([58]);
    }, 60_000);

    test('다른 탭에서 로그아웃한 것을 알게 된 설정 화면에서 단추를 누르면 로그인 화면으로 간다', async () => {
      expect(await callApi('auth.login', account)).toBe(200);
      await openAndRead('/settings', account.email);
      expect(await callApi('auth.logout', {})).toBe(200);
      await page.evaluate(`{
        const later = Date.now() + 16 * 60_000;
        Date.now = () => later;
        window.dispatchEvent(new Event('visibilitychange'));
      }`);
      const signedOut = await readWhen('설정에서 이메일이 사라진다', ({ text }) => !text.includes(account.email));
      expect(signedOut.path).toBe('/settings');

      await page.press('모든 기기에서 로그아웃');
      await page.press('모두 로그아웃');
      await readWhen('로그인 화면으로 간다', ({ path, text }) => path === '/login' && text.includes('가입하기'));
    }, 60_000);
  });
});
