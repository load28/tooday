import { describe, expect, it } from 'bun:test';
import {
  ACCOUNT_PARAM,
  APP_ERROR_CODES,
  accountTag,
  CLIENT_KIND_HEADER,
  NATIVE_CLIENT_KIND,
  SYNC_ACCOUNT_CHANGED_EVENT,
  SYNC_CHANGE_EVENT,
  SYNC_EVENTS_PATH,
  TRPC_ENDPOINT,
} from '@tooday/shared';
import { testConfig } from '#bff/platform/config/testing';
import { memoryStores, testApp } from '#bff/testing';
import { type AppRouterDeps, createAppRouter } from '#bff/trpc/router';

const TASK = { title: '회의', projectId: null, date: '2026-12-23', startAt: '09:00', durationMin: 30 };
const PROCEDURES = createAppRouter({} as AppRouterDeps)._def.procedures as unknown as Record<string, { _def: { type: string } }>;

interface SignedIn {
  user: { id: string };
  accessToken: string;
  refreshToken: string;
}

interface Sent {
  input?: object;
  account?: string;
  token?: string;
}

async function twoAccounts() {
  const config = testConfig({ sseMaxLifetimeMs: 30, sseMaxConnectionsPerUser: 1 });
  const stores = memoryStores(config);
  const app = testApp({ config, ...stores });

  function request(path: string, { account, token }: Sent, init: { method: string; body?: string }) {
    const url = new URL(path, 'http://bff');
    if (account !== undefined) url.searchParams.set(ACCOUNT_PARAM, account);
    return app.request(url.pathname + url.search, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND,
        ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
      },
    });
  }

  async function call(procedure: string, sent: Sent) {
    const input = JSON.stringify(sent.input ?? {});
    const path = `${TRPC_ENDPOINT}/${procedure}`;
    const response =
      PROCEDURES[procedure]?._def.type === 'query'
        ? await request(`${path}?input=${encodeURIComponent(input)}`, sent, { method: 'GET' })
        : await request(path, sent, { method: 'POST', body: input });
    const { result, error } = (await response.json()) as {
      result?: { data: unknown };
      error?: { data: { appCode?: string } };
    };
    return { status: response.status, appCode: error?.data.appCode, data: result?.data };
  }

  async function openEvents(sent: Sent) {
    const response = await request(SYNC_EVENTS_PATH, sent, { method: 'GET' });
    return {
      status: response.status,
      untilClosed: async () => [...(await response.text()).matchAll(/^event: (.+)$/gm)].map(([, name]) => name),
    };
  }

  async function events(sent: Sent) {
    const { status, untilClosed } = await openEvents(sent);
    return { status, names: await untilClosed() };
  }

  const signUp = async (name: string) =>
    (await call('auth.signup', { input: { email: `${name}@tooday.app`, password: 'tooday-pass-123', name } })).data as SignedIn;
  const [before, now] = [await signUp('before'), await signUp('now')];
  return { stores, call, openEvents, events, before, now, token: now.accessToken, otherAccount: accountTag(before.user.id) };
}

const REJECTED = { status: 409, appCode: APP_ERROR_CODES.ACCOUNT_CHANGED, data: undefined };

describe('세션의 사용자와 다른 계정을 밝힌 요청 (T296)', () => {
  it('업무를 저장하지 않고 거절한다', async () => {
    const { call, token, otherAccount } = await twoAccounts();
    expect(await call('task.create', { input: TASK, account: otherAccount, token })).toEqual(REJECTED);
    expect(await call('task.changes', { input: { cursor: 0 }, token })).toMatchObject({ status: 200, data: { tasks: [] } });
  });

  it('라우터의 모든 프로시저 가운데 거절하지 않는 것은 공개 조회와 세션을 묻고 열고 닫는 다섯뿐이다', async () => {
    const { call, token, otherAccount } = await twoAccounts();
    const passed: string[] = [];
    for (const procedure of Object.keys(PROCEDURES)) {
      const answer = await call(procedure, { account: otherAccount, token });
      if (!Bun.deepEquals(answer, REJECTED)) passed.push(procedure);
    }
    expect(passed.sort()).toEqual([
      'auth.getCurrentUser',
      'auth.login',
      'auth.logout',
      'auth.refresh',
      'auth.signup',
      'pub.appConfig',
    ]);
  });

  it('아무 계정도 모른다고 밝힌 것도 거절해, 모든 기기 로그아웃이 다른 계정에 닿지 않는다', async () => {
    const { call, token } = await twoAccounts();
    expect(await call('auth.logoutAll', { account: '', token })).toEqual(REJECTED);
    expect(await call('auth.getCurrentUser', { token })).toMatchObject({ status: 200 });
  });

  it('이 브라우저의 로그아웃은 막지 않는다', async () => {
    const { call, now, token, otherAccount } = await twoAccounts();
    const input = { refreshToken: now.refreshToken };
    expect(await call('auth.logout', { input, account: otherAccount, token })).toMatchObject({ status: 200 });
    expect(await call('auth.getCurrentUser', { token })).toMatchObject({ status: 401 });
  });

  it('SSE는 계정이 바뀌었다는 신호만 보내고 닫으며 연결 자리를 쓰지 않는다', async () => {
    const { openEvents, events, token, otherAccount } = await twoAccounts();
    const changed = { status: 200, names: [SYNC_ACCOUNT_CHANGED_EVENT] };
    const onlySeat = await openEvents({ token });
    expect(await events({ account: otherAccount, token })).toEqual(changed);
    expect(await onlySeat.untilClosed()).toEqual([SYNC_CHANGE_EVENT]);
    expect(await events({ account: otherAccount, token })).toEqual(changed);
    expect(await events({ token })).toEqual({ status: 200, names: [SYNC_CHANGE_EVENT] });
  });

  it('이미 열린 SSE는 연 계정의 변경만 알린다', async () => {
    const { call, openEvents, before, token, otherAccount } = await twoAccounts();
    const opened = await openEvents({ account: otherAccount, token: before.accessToken });
    expect(await call('task.create', { input: TASK, token })).toMatchObject({ status: 200 });
    expect(await opened.untilClosed()).toEqual([SYNC_CHANGE_EVENT]);
  });
});

describe('세션이 없거나 확인하지 못하면 계정보다 먼저 답한다 (T296)', () => {
  it('로그인이 끝난 요청에는 전처럼 401로 답한다', async () => {
    const { call, events, otherAccount } = await twoAccounts();
    const unauthenticated = { status: 401, appCode: APP_ERROR_CODES.UNAUTHENTICATED };
    expect(await call('task.projects', { account: otherAccount })).toMatchObject(unauthenticated);
    expect(await call('task.create', { input: TASK, account: otherAccount })).toMatchObject(unauthenticated);
    expect(await events({ account: otherAccount })).toEqual({ status: 401, names: [] });
  });

  it('세션을 확인하지 못한 요청에는 전처럼 503으로 답한다', async () => {
    const { stores, call, events, token, otherAccount } = await twoAccounts();
    stores.refreshTokens.isSessionLive = () => Promise.reject(new Error('session store down'));
    const unverifiable = { status: 503, appCode: APP_ERROR_CODES.SERVER_BUSY };
    expect(await call('task.projects', { account: otherAccount, token })).toMatchObject(unverifiable);
    expect(await call('task.create', { input: TASK, account: otherAccount, token })).toMatchObject(unverifiable);
    expect(await events({ account: otherAccount, token })).toEqual({ status: 503, names: [] });
  });
});

describe('세션의 사용자를 밝혔거나 아무것도 밝히지 않은 요청 (T296)', () => {
  it.each([
    { name: '밝힘', accountOf: ({ user }: SignedIn) => accountTag(user.id) },
    { name: '밝히지 않음(옛 웹, 네이티브)', accountOf: () => undefined },
  ])('전처럼 처리한다: $name', async ({ accountOf }) => {
    const { call, events, now, token } = await twoAccounts();
    const account = accountOf(now);
    expect(await call('task.create', { input: TASK, account, token })).toMatchObject({ status: 200 });
    expect(await call('task.changes', { input: { cursor: 0 }, account, token })).toMatchObject({
      status: 200,
      data: { tasks: [{ title: TASK.title }] },
    });
    expect(await events({ account, token })).toEqual({ status: 200, names: [SYNC_CHANGE_EVENT] });
    expect(await call('auth.logoutAll', { account, token })).toMatchObject({ status: 200 });
  });
});
