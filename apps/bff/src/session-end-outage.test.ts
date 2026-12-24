import { describe, expect, it, spyOn } from 'bun:test';
import { TRPC_ENDPOINT } from '@tooday/shared';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { testConfig } from '#bff/platform/config/testing';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';
import { recordingLogger, silentLogger } from '#bff/platform/testing';
import { memoryStores, testApp } from '#bff/testing';

const PASSWORD = 'tooday-session-end-old';
const NEW_PASSWORD = 'tooday-session-end-new';

const LOGOUT_ALL = { procedure: 'auth.logoutAll', input: undefined, storesCutoff: 'setSessionsValidAfter' } as const;
const CHANGE_PASSWORD = {
  procedure: 'auth.changePassword',
  input: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
  storesCutoff: 'replacePassword',
} as const;
const DELETE_ACCOUNT = {
  procedure: 'auth.deleteAccount',
  input: { password: PASSWORD },
  storesCutoff: 'setSessionsValidAfter',
} as const;

type Ending = typeof LOGOUT_ALL | typeof CHANGE_PASSWORD | typeof DELETE_ACCOUNT;

const LONGER_THAN_STALL = { everyMs: 1, withinMs: 60_000 };
const SHORTER_THAN_STALL = { everyMs: 1, withinMs: 10 };
const STORE_DOWN = 'session store down';

async function signedIn(sessionStoreRetry = LONGER_THAN_STALL) {
  const config = testConfig({ sessionStoreRetry });
  const stores = memoryStores(config);
  const { users, refreshTokens } = stores;
  const { id: userId } = await users.create({ email: 'end@tooday.app', password: PASSWORD, name: '끝', requestId: null });
  const { sessionId } = await refreshTokens.issue(userId);
  const accessTokens = createAccessTokenService({ secret: config.jwtSecret, previousSecret: null, ttlMs: config.accessTtlMs });
  const accessToken = await accessTokens.sign({ userId, sessionId });
  const revocations = new InMemorySyncBroker({ logger: silentLogger });
  const liveAtSseClose: Promise<boolean>[] = [];
  revocations.onSessionsRevoked(() => void liveAtSseClose.push(refreshTokens.isSessionLive(sessionId)));
  const { lines, logger } = recordingLogger();
  const app = testApp({ config, ...stores, revocations, logger });
  return {
    users,
    refreshTokens,
    failRevoking({ times, afterRevoking = false }: { times: number; afterRevoking?: boolean }) {
      const revokeAllForUser = refreshTokens.revokeAllForUser.bind(refreshTokens);
      let left = times;
      refreshTokens.revokeAllForUser = async (id) => {
        if (left === 0) return revokeAllForUser(id);
        left -= 1;
        if (afterRevoking) await revokeAllForUser(id);
        throw new Error(STORE_DOWN);
      };
    },
    liveAtSseClose: () => Promise.all(liveAtSseClose),
    isSessionLive: () => refreshTokens.isSessionLive(sessionId),
    loggedErrors: () => lines.filter(({ level }) => level === 'error').map(({ fields }) => fields?.message),
    async end({ procedure, input }: Ending) {
      const res = await app.request(`${TRPC_ENDPOINT}/${procedure}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify(input),
      });
      return { status: res.status, changesCookies: res.headers.getSetCookie().length > 0 };
    },
  };
}

const SUCCEEDED = { status: 200, changesCookies: true };
const FAILED = { status: 500, changesCookies: false };

describe.each([LOGOUT_ALL, CHANGE_PASSWORD, DELETE_ACCOUNT])('$procedure: 세션 저장소가 멈췄을 때 (T350)', (ending) => {
  it('잠깐 멈췄다 돌아오면 요청 하나로 끝난다. 무효화 시각은 한 번만 저장하고, SSE는 폐기한 뒤 한 번만 닫는다', async () => {
    const { users, failRevoking, end, isSessionLive, liveAtSseClose } = await signedIn();
    const storeCutoff = spyOn(users, ending.storesCutoff);
    failRevoking({ times: 2 });
    expect(await end(ending)).toEqual(SUCCEEDED);
    expect(storeCutoff).toHaveBeenCalledTimes(1);
    expect(await isSessionLive()).toBe(false);
    expect(await liveAtSseClose()).toEqual([false]);
  });

  it('폐기는 됐는데 답을 잃었으면 다시 폐기해도 성공이다', async () => {
    const { failRevoking, end, isSessionLive, liveAtSseClose } = await signedIn();
    failRevoking({ times: 1, afterRevoking: true });
    expect(await end(ending)).toEqual(SUCCEEDED);
    expect(await isSessionLive()).toBe(false);
    expect(await liveAtSseClose()).toEqual([false]);
  });

  it('계속 멈춰 있으면 저장소의 오류로 실패하고 계정을 지우지 않는다. 무효화 시각은 저장됐으므로 SSE는 닫는다', async () => {
    const { users, failRevoking, end, liveAtSseClose, loggedErrors } = await signedIn(SHORTER_THAN_STALL);
    const deleteAccount = spyOn(users, 'deleteAccount');
    failRevoking({ times: Number.POSITIVE_INFINITY });
    expect(await end(ending)).toEqual(FAILED);
    expect(loggedErrors()).toEqual([STORE_DOWN]);
    expect(await liveAtSseClose()).toEqual([true]);
    expect(deleteAccount).not.toHaveBeenCalled();
  });

  it('무효화 시각을 저장하지 못하면 다시 하지 않고 실패한다. 세션도 SSE도 그대로다', async () => {
    const { users, end, isSessionLive, liveAtSseClose } = await signedIn();
    const storeCutoff = spyOn(users, ending.storesCutoff).mockRejectedValue(new Error('db down'));
    expect(await end(ending)).toEqual(FAILED);
    expect(storeCutoff).toHaveBeenCalledTimes(1);
    expect(await isSessionLive()).toBe(true);
    expect(await liveAtSseClose()).toEqual([]);
  });
});

it('auth.changePassword: 폐기를 다시 한 뒤에 준 새 세션은 살아 있다 (T350)', async () => {
  const { refreshTokens, failRevoking, end } = await signedIn();
  const issue = refreshTokens.issue.bind(refreshTokens);
  const issuedIds: string[] = [];
  refreshTokens.issue = async (userId) => {
    const session = await issue(userId);
    issuedIds.push(session.sessionId);
    return session;
  };
  failRevoking({ times: 1, afterRevoking: true });
  expect(await end(CHANGE_PASSWORD)).toEqual(SUCCEEDED);
  expect(await Promise.all(issuedIds.map((sessionId) => refreshTokens.isSessionLive(sessionId)))).toEqual([true]);
});

it('auth.changePassword: 새 세션을 발급하다 실패하면 다시 발급하지 않고 실패한다 (T350)', async () => {
  const { refreshTokens, end } = await signedIn();
  const issue = spyOn(refreshTokens, 'issue').mockRejectedValueOnce(new Error(STORE_DOWN));
  expect(await end(CHANGE_PASSWORD)).toEqual(FAILED);
  expect(issue).toHaveBeenCalledTimes(1);
});
