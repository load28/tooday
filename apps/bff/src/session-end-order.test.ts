import { expect, it } from 'bun:test';
import { TRPC_ENDPOINT } from '@tooday/shared';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { loadConfig } from '#bff/platform/config';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';
import { silentLogger } from '#bff/platform/testing';
import { memoryStores, testApp } from '#bff/testing';

const PASSWORD = 'tooday-session-end-old';
const NEW_PASSWORD = 'tooday-session-end-new';

const INPUTS = {
  'auth.logoutAll': undefined,
  'auth.changePassword': { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
  'auth.deleteAccount': { password: PASSWORD },
};

type Step = 'SSE를 닫는다' | '새 세션을 준다' | '계정을 지운다';

const ENDED = { cutoffStored: true, live: false };

async function stepsWhile(procedure: keyof typeof INPUTS) {
  const config = loadConfig({ NODE_ENV: 'test' });
  const stores = memoryStores(config);
  const { users, refreshTokens } = stores;
  const { id: userId } = await users.create({ email: 'end@tooday.app', password: PASSWORD, name: '끝', requestId: null });
  const { sessionId } = await refreshTokens.issue(userId);
  const accessTokens = createAccessTokenService({ secret: config.jwtSecret, previousSecret: null, ttlMs: config.accessTtlMs });
  const accessToken = await accessTokens.sign({ userId, sessionId });

  const oldSessionAt = async (step: Step) => {
    const [cutoff, live] = await Promise.all([users.getSessionCutoff(userId), refreshTokens.isSessionLive(sessionId)]);
    return { step, cutoffStored: cutoff.validAfterSeconds !== null, live };
  };
  const steps: ReturnType<typeof oldSessionAt>[] = [];
  const noted =
    <Args extends unknown[], Result>(step: Step, run: (...args: Args) => Promise<Result>) =>
    (...args: Args): Promise<Result> => {
      steps.push(oldSessionAt(step));
      return run(...args);
    };
  const slow =
    <Args extends unknown[], Result>(run: (...args: Args) => Promise<Result>) =>
    async (...args: Args): Promise<Result> => {
      await Bun.sleep(0);
      return run(...args);
    };
  users.setSessionsValidAfter = slow(users.setSessionsValidAfter.bind(users));
  refreshTokens.revokeAllForUser = slow(refreshTokens.revokeAllForUser.bind(refreshTokens));
  refreshTokens.issue = noted('새 세션을 준다', refreshTokens.issue.bind(refreshTokens));
  users.deleteAccount = noted('계정을 지운다', users.deleteAccount.bind(users));
  const revocations = new InMemorySyncBroker({ logger: silentLogger });
  revocations.onSessionsRevoked(() => void steps.push(oldSessionAt('SSE를 닫는다')));

  const res = await testApp({ config, ...stores, revocations }).request(`${TRPC_ENDPOINT}/${procedure}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(INPUTS[procedure]),
  });
  expect(res.status).toBe(200);
  return Promise.all(steps);
}

it.each([
  { procedure: 'auth.logoutAll', step: 'SSE를 닫는다', why: '끊긴 기기가 옛 세션으로 다시 붙지 못한다' },
  { procedure: 'auth.changePassword', step: 'SSE를 닫는다', why: '끊긴 기기가 옛 세션으로 다시 붙지 못한다' },
  { procedure: 'auth.changePassword', step: '새 세션을 준다', why: '방금 준 세션까지 끝내지 않는다' },
] as const)('$procedure: 옛 세션을 모두 끝낸 뒤에 $step — $why (T348)', async ({ procedure, step }) => {
  const steps = await stepsWhile(procedure);
  expect(steps.filter((noted) => noted.step === step)).toEqual([{ step, ...ENDED }]);
});

it('auth.deleteAccount: 옛 세션을 모두 끝내고 SSE까지 닫은 뒤에 계정을 지운다 — 삭제가 실패해도 탈취된 세션이 남지 않는다 (T348)', async () => {
  expect(await stepsWhile('auth.deleteAccount')).toEqual([
    { step: 'SSE를 닫는다', ...ENDED },
    { step: '계정을 지운다', ...ENDED },
  ]);
});
