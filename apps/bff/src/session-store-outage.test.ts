import { afterEach, describe, expect, it, jest } from 'bun:test';
import { CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, SYNC_EVENTS_PATH, TRPC_ENDPOINT } from '@tooday/shared';
import { decode } from 'hono/jwt';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { SqlUserStore } from '#bff/modules/auth/adapters/sql';
import type { BffConfig } from '#bff/platform/config';
import { testConfig } from '#bff/platform/config/testing';
import { createPostgresDatabase } from '#bff/platform/db/postgres';
import { domainErrorMessage } from '#bff/platform/errors';
import { createRedisClient } from '#bff/platform/redis/client';
import { recordingLogger, silentLogger } from '#bff/platform/testing';
import { SSE_LIMIT_RETRY_MS } from '#bff/sync-events';
import { memoryStores, testApp } from '#bff/testing';
import { type AppRouterDeps, createAppRouter } from '#bff/trpc/router';

const CREDENTIALS = { email: 'one@tooday.app', password: 'tooday-pass-123' };
const TASK = { title: '회의', projectId: null, date: '2026-12-23', startAt: '09:00', durationMin: 30 };
const BRIEF_RETRY = { everyMs: 5, withinMs: 1_000 };

async function open(overrides: Partial<BffConfig> = {}) {
  const config = testConfig(overrides);
  const stores = memoryStores(config);
  const { lines, logger } = recordingLogger();
  const causes = () => lines.filter(({ message }) => message === 'session_check_failed');
  const app = testApp({ config, ...stores, logger });
  const post = (procedure: string, input: object, headers: Record<string, string> = {}) =>
    app.request(`${TRPC_ENDPOINT}/${procedure}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND, ...headers },
      body: JSON.stringify(input),
    });
  const { data } = (await (await post('auth.signup', { ...CREDENTIALS, name: '하나' })).json()).result;
  const signedIn = { Authorization: `Bearer ${data.accessToken}` };
  const isSessionLive = stores.refreshTokens.isSessionLive.bind(stores.refreshTokens);
  return {
    config,
    stores,
    lines,
    causes,
    post,
    signedIn,
    accessToken: data.accessToken as string,
    refreshToken: data.refreshToken as string,
    get: (path: string, headers: Record<string, string> = signedIn) => app.request(path, { headers }),
    breakSessionStore(times = Number.POSITIVE_INFINITY) {
      let left = times;
      stores.refreshTokens.isSessionLive = async (sessionId) => {
        if (left === 0) return isSessionLive(sessionId);
        left -= 1;
        throw new Error('session store down');
      };
    },
  };
}

const fromBrowser = (cookies: Record<string, string>) => ({
  [CLIENT_KIND_HEADER]: 'browser',
  Origin: 'http://localhost:3000',
  Cookie: Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join('; '),
});

async function settle(): Promise<void> {
  for (let turn = 0; turn < 200; turn += 1) await Promise.resolve();
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const CHANGES = `${TRPC_ENDPOINT}/task.changes?input=${encodeURIComponent('{"cursor":0}')}`;
const CURRENT_USER = `${TRPC_ENDPOINT}/auth.getCurrentUser`;

describe('세션 저장소가 답하지 못할 때 (T293)', () => {
  it.each([CHANGES, CURRENT_USER])('%s는 로그인하지 않은 것(401)이 아니라 잠시 뒤 다시 하라고(503) 답한다', async (path) => {
    const { get, breakSessionStore } = await open();
    breakSessionStore();
    const response = await get(path);
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('1');
    expect(response.headers.getSetCookie()).toEqual([]);
    expect((await response.json()).error.data.appCode).toBe('SERVER_BUSY');
  });

  it('쓰기도 503이고 저장소에 닿지 않는다', async () => {
    const { stores, post, signedIn, breakSessionStore } = await open();
    const create = jest.spyOn(stores.tasks, 'create');
    breakSessionStore();
    expect((await post('task.create', TASK, signedIn)).status).toBe(503);
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    { random: 0, retry: 5_000 },
    { random: 0.5, retry: 15_000 },
    { random: 0.9999, retry: 24_998 },
  ])('SSE는 신호 없이 5~25초에서 고른 재접속 대기만 답하고 닫는다: 무작위 $random (T334)', async ({ random, retry }) => {
    const { get, breakSessionStore } = await open();
    breakSessionStore();
    jest.spyOn(Math, 'random').mockReturnValue(random);
    const response = await get(SYNC_EVENTS_PATH);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toStartWith('text/event-stream');
    expect(await response.text()).toBe(`retry: ${retry}\n\n`);
  });

  it('확인하지 못한 SSE는 연결 자리를 쓰지 않아, 저장소가 돌아오면 변경 신호부터 받으며 붙는다 (T334)', async () => {
    const { get, breakSessionStore } = await open({ sseMaxConnectionsPerUser: 1 });
    breakSessionStore(3);
    for (let request = 0; request < 3; request += 1) await get(SYNC_EVENTS_PATH);
    const live = (await get(SYNC_EVENTS_PATH)).body?.pipeThrough(new TextDecoderStream()).getReader();
    expect((await live?.read())?.value).toStartWith('event: change');
    expect(await (await get(SYNC_EVENTS_PATH)).text()).toBe(`retry: ${SSE_LIMIT_RETRY_MS}\n\n`);
    await live?.cancel();
  });

  it('열려 있던 SSE는 다음 핑에서 확인하지 못하면 닫는다', async () => {
    const { get, causes, breakSessionStore } = await open();
    jest.useFakeTimers();
    const response = await get(SYNC_EVENTS_PATH);
    let received: string | null = null;
    void response.text().then((text) => {
      received = text;
    });
    await settle();
    breakSessionStore();
    jest.advanceTimersByTime(25_000);
    await settle();
    expect(received).toStartWith('event: change');
    expect(received).not.toContain('event: ping');
    expect(causes()).toHaveLength(1);
    expect((await get(CHANGES)).status).toBe(503);
    expect(causes()).toHaveLength(1);
  });

  it('잠깐 멈췄다 돌아오면 조회, 쓰기, SSE 입장이 요청 하나로 이어지고 쓰기는 한 번만 된다', async () => {
    const { causes, get, post, signedIn, breakSessionStore } = await open({ sessionStoreRetry: BRIEF_RETRY });
    const id = crypto.randomUUID();
    breakSessionStore(2);
    expect((await post('task.create', { ...TASK, id }, signedIn)).status).toBe(200);
    breakSessionStore(2);
    const updated = await post('task.update', { id, patch: { title: '새 이름' } }, signedIn);
    expect(await updated.json()).toMatchObject({ result: { data: { task: { id, title: '새 이름', version: 2 } } } });
    for (const path of [CURRENT_USER, CHANGES, SYNC_EVENTS_PATH]) {
      breakSessionStore(2);
      expect((await get(path)).status).toBe(200);
    }
    expect(causes()).toEqual([]);
  });

  it('핑 때 잠깐 멈췄다 돌아오면 열려 있던 SSE를 닫지 않는다', async () => {
    const { get, breakSessionStore } = await open({ sessionStoreRetry: BRIEF_RETRY });
    jest.useFakeTimers();
    const events = (await get(SYNC_EVENTS_PATH)).body?.pipeThrough(new TextDecoderStream()).getReader();
    expect((await events?.read())?.value).toStartWith('event: change');
    await settle();
    breakSessionStore(2);
    jest.advanceTimersByTime(25_000);
    jest.useRealTimers();
    expect((await events?.read())?.value).toStartWith('event: ping');
    await events?.cancel();
  });

  it('자격 증명이 없거나 틀리면 저장소와 상관없이 전과 같다', async () => {
    const { get, breakSessionStore } = await open();
    breakSessionStore();
    const invalid = { Authorization: 'Bearer invalid' };
    expect((await get(CURRENT_USER, {})).status).toBe(200);
    for (const path of [CURRENT_USER, CHANGES]) expect((await get(path, invalid)).status).toBe(401);
    const rejected = await get(SYNC_EVENTS_PATH, invalid);
    expect(rejected.status).toBe(401);
    expect((await rejected.json()).error).toEqual({ code: 'UNAUTHENTICATED', message: domainErrorMessage('UNAUTHENTICATED') });
  });

  it('세션 확인이 필요 없는 로그인·갱신·로그아웃·공개 조회는 그대로 된다', async () => {
    const { get, post, signedIn, refreshToken, breakSessionStore } = await open();
    breakSessionStore();
    const publicPath = `${TRPC_ENDPOINT}/pub.appConfig`;
    expect((await get(publicPath)).status).toBe(200);
    expect((await post('auth.login', CREDENTIALS, signedIn)).status).toBe(200);
    expect((await post('auth.refresh', { refreshToken }, signedIn)).status).toBe(200);
    expect((await post('auth.logout', {}, signedIn)).status).toBe(200);
  });
});

describe('저장소가 멈췄을 때의 로그아웃 (T307)', () => {
  async function failingRevoke(times: number, { afterDone = false } = {}) {
    const context = await open({ sessionStoreRetry: BRIEF_RETRY });
    const { refreshTokens } = context.stores;
    const revoke = refreshTokens.revoke.bind(refreshTokens);
    let left = times;
    refreshTokens.revoke = async (token) => {
      if (left === 0) return revoke(token);
      left -= 1;
      if (afterDone) await revoke(token);
      throw new Error('session store down');
    };
    return context;
  }

  it.each([
    {
      from: '네이티브, 액세스 토큰 있음',
      logout: ({ post, signedIn, refreshToken }: Context) => post('auth.logout', { refreshToken }, signedIn),
    },
    {
      from: '네이티브, 액세스 토큰 없음',
      logout: ({ post, refreshToken }: Context) => post('auth.logout', { refreshToken }),
    },
    {
      from: '브라우저, 액세스 쿠키 있음',
      logout: ({ post, config, accessToken, refreshToken }: Context) =>
        post(
          'auth.logout',
          {},
          fromBrowser({ [config.accessCookieName]: accessToken, [config.refreshCookieName]: refreshToken }),
        ),
    },
    {
      from: '브라우저, 액세스 쿠키 없음',
      logout: ({ post, config, refreshToken }: Context) =>
        post('auth.logout', {}, fromBrowser({ [config.refreshCookieName]: refreshToken })),
    },
  ])('잠깐 멈췄다 돌아오면 요청 하나로 끝난다: $from', async ({ logout }) => {
    const context = await failingRevoke(2);
    expect((await logout(context)).status).toBe(200);
    expect((await context.get(CURRENT_USER)).status).toBe(401);
  });

  it('폐기는 됐는데 답을 잃었으면 다시 폐기해도 성공이다', async () => {
    const { get, post, refreshToken } = await failingRevoke(1, { afterDone: true });
    expect((await post('auth.logout', { refreshToken })).status).toBe(200);
    expect((await get(CURRENT_USER)).status).toBe(401);
  });

  it('계속 멈춰 있으면 실패로 답하고 쿠키를 지우지 않는다', async () => {
    const { get, post, refreshToken } = await failingRevoke(Number.POSITIVE_INFINITY);
    const response = await post('auth.logout', { refreshToken });
    expect(response.status).toBe(500);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect((await get(CURRENT_USER)).status).toBe(200);
  });
});

describe('저장소가 멈췄을 때의 갱신 (T311)', () => {
  const DOWN = new Error('session store down');
  const KEY = 'k'.repeat(43);
  const CLIENTS = [
    { client: '갱신 키를 보내는', key: { refreshKey: KEY } },
    { client: '갱신 키를 보내지 않는', key: {} },
  ];

  async function signedInWithRetry(overrides: Partial<BffConfig> = {}) {
    const context = await open({ sessionStoreRetry: BRIEF_RETRY, ...overrides });
    const { refreshTokens, users } = context.stores;
    const rotate = refreshTokens.rotate.bind(refreshTokens);
    const asked = {
      find: jest.spyOn(refreshTokens, 'findRenewableUserId'),
      cutoff: jest.spyOn(users, 'getSessionCutoff'),
      rotate: jest.spyOn(refreshTokens, 'rotate'),
      revoke: jest.spyOn(refreshTokens, 'revoke'),
    };
    return {
      ...context,
      asked,
      loseRotatedAnswer: (meanwhile: () => Promise<unknown> = async () => {}) =>
        asked.rotate.mockImplementationOnce(async (...args) => {
          await rotate(...args);
          await meanwhile();
          throw DOWN;
        }),
      renewed: async (input: { refreshToken: string; refreshKey?: string }) => {
        const response = await context.post('auth.refresh', input);
        expect(response.status).toBe(200);
        return (await response.json()).result.data as { accessToken: string; refreshToken: string };
      },
      oldSession: async () => (await context.get(CURRENT_USER)).status,
      reuseAlerts: () => context.lines.filter(({ message }) => message === 'auth_refresh_reuse_detected').length,
    };
  }

  const STEPS = ['find', 'cutoff', 'rotate'] as const;

  it.each(STEPS.flatMap((step) => CLIENTS.map((from) => ({ step, ...from }))))(
    '잠깐 멈췄다 돌아오면 요청 하나로 이어진다: $client 클라이언트, $step',
    async ({ step, key }) => {
      const { get, refreshToken, asked, renewed, reuseAlerts } = await signedInWithRetry();
      asked[step].mockRejectedValueOnce(DOWN).mockRejectedValueOnce(DOWN);
      const next = await renewed({ refreshToken, ...key });
      expect((await get(CURRENT_USER, { Authorization: `Bearer ${next.accessToken}` })).status).toBe(200);
      await renewed({ refreshToken: next.refreshToken });
      expect(reuseAlerts()).toBe(0);
    },
  );

  it.each(CLIENTS)('물을 때마다 다른 단계가 실패해도 이어진다: $client 클라이언트', async ({ key }) => {
    const { refreshToken, asked, loseRotatedAnswer, renewed, reuseAlerts } = await signedInWithRetry();
    asked.find.mockRejectedValueOnce(DOWN);
    asked.cutoff.mockRejectedValueOnce(DOWN);
    loseRotatedAnswer();
    const next = await renewed({ refreshToken, ...key });
    expect(asked.find).toHaveBeenCalledTimes(4);
    await renewed({ refreshToken: next.refreshToken });
    expect(reuseAlerts()).toBe(0);
  });

  it('쿠키로 갱신하는 브라우저도 이어지고 새 쿠키를 받는다', async () => {
    const { config, get, post, refreshToken, asked, loseRotatedAnswer } = await signedInWithRetry();
    asked.find.mockRejectedValueOnce(DOWN);
    loseRotatedAnswer();
    const oldCookies = fromBrowser({ [config.refreshCookieName]: refreshToken });
    const response = await post('auth.refresh', { refreshKey: KEY }, oldCookies);
    expect(response.status).toBe(200);
    expect((await response.json()).result.data).toEqual({ ok: true });
    const cookies: Record<string, string> = Object.fromEntries(
      response.headers.getSetCookie().map((cookie) => cookie.split(/[=;]/, 2)),
    );
    expect(cookies[config.refreshCookieName]).not.toBe(refreshToken);
    expect((await get(CURRENT_USER, fromBrowser(cookies))).status).toBe(200);
    expect((await post('auth.refresh', {}, fromBrowser(cookies))).status).toBe(200);
  });

  it('잠깐 멈춘 사이 갱신 둘이 겹치면 하나만 새 토큰을 받고, 다른 하나는 다시 묻지 않고 409로 답한다 (T327)', async () => {
    const { post, refreshToken, asked, renewed, reuseAlerts } = await signedInWithRetry({ refreshReuseGraceMs: 60_000 });
    asked.rotate.mockRejectedValueOnce(DOWN).mockRejectedValueOnce(DOWN);
    const answers = await Promise.all(
      [KEY, 'o'.repeat(43)].map((refreshKey) => post('auth.refresh', { refreshToken, refreshKey })),
    );
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(asked.rotate).toHaveBeenCalledTimes(4);
    for (const answer of answers) {
      const { result, error } = await answer.json();
      if (answer.status === 200) await renewed({ refreshToken: result.data.refreshToken });
      else expect(error.data.appCode).toBe('REFRESH_SUPERSEDED');
    }
    expect(reuseAlerts()).toBe(0);
  });

  it('계속 멈춰 있으면 실패로 답하고 쿠키를 지우지 않으며, 돌아온 뒤 같은 토큰으로 갱신된다', async () => {
    const { post, refreshToken, asked, renewed } = await signedInWithRetry();
    asked.rotate.mockRejectedValue(DOWN);
    const response = await post('auth.refresh', { refreshToken });
    expect(response.status).toBe(500);
    expect(response.headers.getSetCookie()).toEqual([]);
    asked.rotate.mockRestore();
    await renewed({ refreshToken });
  });

  const ENDINGS = [
    { ending: '로그아웃', end: ({ post, refreshToken }: Context) => post('auth.logout', { refreshToken }) },
    { ending: '모든 기기에서 로그아웃', end: ({ post, signedIn }: Context) => post('auth.logoutAll', {}, signedIn) },
    {
      ending: '비밀번호 변경',
      end: ({ post, signedIn }: Context) =>
        post('auth.changePassword', { currentPassword: CREDENTIALS.password, newPassword: 'tooday-next-456' }, signedIn),
    },
  ];

  it.each(ENDINGS.flatMap((how) => CLIENTS.map((from) => ({ ...how, ...from }))))(
    '토큰을 바꾼 답을 잃은 사이 끝난 세션은 되살리지 않는다: $ending, $client 클라이언트',
    async ({ end, key }) => {
      const context = await signedInWithRetry();
      const { post, refreshToken, loseRotatedAnswer, oldSession, reuseAlerts } = context;
      loseRotatedAnswer(async () => expect((await end(context)).status).toBe(200));
      expect((await post('auth.refresh', { refreshToken, ...key })).status).toBe(401);
      expect(await oldSession()).toBe(401);
      expect(reuseAlerts()).toBe(0);
    },
  );

  it('다시 물을 때 무효화 시각도 다시 읽고, 폐기가 잠깐 실패해도 폐기한 뒤 401로 답한다', async () => {
    const { stores, post, refreshToken, asked, loseRotatedAnswer, oldSession } = await signedInWithRetry();
    loseRotatedAnswer(async () => asked.cutoff.mockResolvedValue({ exists: false, validAfterSeconds: null }));
    asked.revoke.mockRejectedValueOnce(DOWN).mockRejectedValueOnce(DOWN);
    expect((await post('auth.refresh', { refreshToken })).status).toBe(401);
    stores.users.getSessionCutoff = async () => ({ exists: true, validAfterSeconds: null });
    expect(await oldSession()).toBe(401);
  });

  it.each(CLIENTS)(
    '키 없이 먼저 바뀐 옛 토큰은 다시 물어서 드러나도 재사용이고 한 번 알린다: $client 클라이언트',
    async ({ key }) => {
      const { post, refreshToken, asked, renewed, oldSession, reuseAlerts } = await signedInWithRetry();
      const stolen = await renewed({ refreshToken });
      asked.rotate.mockClear();
      asked.find.mockRejectedValueOnce(DOWN);
      expect((await post('auth.refresh', { refreshToken, ...key })).status).toBe(401);
      expect(asked.rotate).toHaveBeenCalledTimes(1);
      expect(reuseAlerts()).toBe(1);
      expect(await oldSession()).toBe(401);
      expect((await post('auth.refresh', { refreshToken: stolen.refreshToken })).status).toBe(401);
      expect(reuseAlerts()).toBe(1);
    },
  );

  it('모르는 토큰은 한 번만 묻고 거절한다', async () => {
    const { post, asked } = await signedInWithRetry();
    expect((await post('auth.refresh', { refreshToken: 'unknown' })).status).toBe(401);
    expect(asked.find).toHaveBeenCalledTimes(1);
  });
});

describe('세션을 확인하는 요청 (T307)', () => {
  async function counted() {
    const context = await open();
    const { stores } = context;
    const live = jest.spyOn(stores.refreshTokens, 'isSessionLive');
    const cutoff = jest.spyOn(stores.users, 'getSessionCutoff');
    const checks = () => ({ live: live.mock.calls.length, cutoff: cutoff.mock.calls.length });
    return { ...context, checks };
  }

  it.each([
    { name: 'pub.appConfig', send: ({ get }: Context) => get(`${TRPC_ENDPOINT}/pub.appConfig`) },
    {
      name: 'auth.signup',
      send: ({ post, signedIn }: Context) =>
        post('auth.signup', { ...CREDENTIALS, email: 'two@tooday.app', name: '둘' }, signedIn),
    },
    { name: 'auth.login', send: ({ post, signedIn }: Context) => post('auth.login', CREDENTIALS, signedIn) },
    { name: 'auth.logout', send: ({ post, signedIn, refreshToken }: Context) => post('auth.logout', { refreshToken }, signedIn) },
  ])('살아 있는 토큰이 실려도 그 세션을 확인하지 않는다: $name', async ({ send }) => {
    const context = await counted();
    expect((await send(context)).status).toBe(200);
    expect(context.checks()).toEqual({ live: 0, cutoff: 0 });
  });

  it('auth.refresh는 갱신할 세션의 무효화 시각만 읽고, 실려 온 액세스 토큰의 세션은 확인하지 않는다', async () => {
    const { post, signedIn, refreshToken, checks } = await counted();
    expect((await post('auth.refresh', { refreshToken }, signedIn)).status).toBe(200);
    expect(checks()).toEqual({ live: 0, cutoff: 1 });
  });

  it.each([
    { name: '조회 하나', path: CHANGES },
    { name: '세션 프로브', path: CURRENT_USER },
    {
      name: '한 요청에 묶은 조회 셋',
      path: `${TRPC_ENDPOINT}/task.changes,task.projects,auth.getCurrentUser?batch=1&input=${encodeURIComponent('{"0":{"cursor":0}}')}`,
    },
  ])('한 요청에서는 한 번만 묻는다: $name', async ({ path }) => {
    const { get, checks } = await counted();
    expect((await get(path)).status).toBe(200);
    expect(checks()).toEqual({ live: 1, cutoff: 1 });
  });

  const PROCEDURES = Object.entries(
    createAppRouter({} as AppRouterDeps)._def.procedures as unknown as Record<string, { _def: { type: string } }>,
  );

  it.each([
    {
      session: '폐기된 세션을 401로',
      status: 401,
      spoil: ({ stores, refreshToken }: Context) => stores.refreshTokens.revoke(refreshToken),
    },
    { session: '확인하지 못한 세션을 503으로', status: 503, spoil: ({ breakSessionStore }: Context) => breakSessionStore() },
  ])('라우터의 모든 프로시저 가운데 $session 거절하지 않는 것은 다섯뿐이다', async ({ status, spoil }) => {
    const context = await counted();
    const { get, post, signedIn, checks } = context;
    await spoil(context);
    const unchecked: string[] = [];
    for (const [path, { _def }] of PROCEDURES) {
      const before = checks().cutoff;
      const response = _def.type === 'query' ? await get(`${TRPC_ENDPOINT}/${path}`) : await post(path, {}, signedIn);
      if (checks().cutoff === before || response.status !== status) unchecked.push(path);
    }
    expect(unchecked.sort()).toEqual(['auth.login', 'auth.logout', 'auth.refresh', 'auth.signup', 'pub.appConfig']);
  });
});

type Context = Awaited<ReturnType<typeof open>>;

describe('세션을 확인하지 못한 까닭의 로그 (T293)', () => {
  it('tRPC와 SSE를 합쳐 한 줄이고, 저장소의 실패인지 코드의 오류인지 문구와 스택으로 가린다', async () => {
    const { stores, causes, get } = await open();
    stores.users.getSessionCutoff = () => Promise.reject(new TypeError('cutoff is not a function'));
    for (const path of [CHANGES, CURRENT_USER]) expect((await get(path)).status).toBe(503);
    await get(SYNC_EVENTS_PATH);
    expect(causes()).toEqual([
      {
        level: 'warn',
        message: 'session_check_failed',
        fields: {
          message: 'cutoff is not a function',
          stack: expect.stringMatching(/^TypeError: cutoff is not a function\n\s+at /),
          suppressed: 0,
        },
      },
    ]);
  });

  it.each([CHANGES, CURRENT_USER, SYNC_EVENTS_PATH])('%s에서 처음 실패해도 까닭이 남는다', async (path) => {
    const { causes, get, breakSessionStore } = await open();
    breakSessionStore();
    await get(path);
    expect(causes()).toEqual([
      { level: 'warn', message: 'session_check_failed', fields: expect.objectContaining({ message: 'session store down' }) },
    ]);
  });

  it('확인할 수 있으면 살아 있든 폐기됐든 남기지 않는다', async () => {
    const { stores, causes, get, refreshToken } = await open();
    expect((await get(CHANGES)).status).toBe(200);
    await stores.refreshTokens.revoke(refreshToken);
    expect((await get(CHANGES)).status).toBe(401);
    expect(causes()).toEqual([]);
  });

  it('오류에 딸린 원인과 속성은 싣지 않는다', async () => {
    const { stores, lines, causes, get } = await open();
    const hidden = crypto.randomUUID();
    const failure = Object.assign(new Error('conn lost', { cause: new Error(hidden) }), {
      client: { password: hidden },
      detail: hidden,
    });
    stores.refreshTokens.isSessionLive = () => Promise.reject(failure);
    expect((await get(CHANGES)).status).toBe(503);
    expect(causes()).toHaveLength(1);
    expect(JSON.stringify(lines)).not.toContain(hidden);
  });

  it.each(['Redis', 'PostgreSQL'])('%s에 붙지 못한 까닭에 토큰, 세션 id, 이메일, 연결 비밀번호가 없다', async (store) => {
    const { config, stores, lines, causes, get, accessToken, refreshToken } = await open();
    const password = crypto.randomUUID();
    const sessionId = String(decode(accessToken).payload.sid);
    const redis = createRedisClient(`redis://app:${password}@127.0.0.1:1`, {
      name: 'outage',
      logger: silentLogger,
      commandTimeoutMs: 50,
    });
    const db = createPostgresDatabase({
      url: `postgres://app:${password}@127.0.0.1:1/tooday`,
      poolSize: 1,
      timeouts: config.pgTimeouts,
      logger: silentLogger,
    });
    const unreachable = {
      Redis: () => {
        const sessions = new RedisRefreshTokenStore({ redis, idleTtlMs: 1000, absoluteTtlMs: 1000, reuseGraceMs: 0 });
        stores.refreshTokens.isSessionLive = (id) => sessions.isSessionLive(id);
      },
      PostgreSQL: () => {
        const users = new SqlUserStore(db);
        stores.users.getSessionCutoff = (id) => users.getSessionCutoff(id);
      },
    };
    unreachable[store as keyof typeof unreachable]();
    try {
      expect((await get(CHANGES)).status).toBe(503);
      expect(causes()).toHaveLength(1);
      const dump = JSON.stringify(lines);
      for (const secret of [accessToken, refreshToken, sessionId, CREDENTIALS.email, password])
        expect(dump).not.toContain(secret);
    } finally {
      redis.close();
      await db.destroy();
    }
  });
});
