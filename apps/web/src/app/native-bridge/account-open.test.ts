import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openAppAccount } from '@/app/native-bridge/account-open';
import { type NativeConnection, startNativeConnection } from '@/app/native-bridge/connection';
import { fakeTransport } from '@/app/native-bridge/transport.fixture';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

async function inApp(capabilities: string[] = ['session.renew', 'session.end', 'account.open']) {
  const fake = fakeTransport();
  const connecting = startNativeConnection(fake.transport);
  const answerLast = (body: object) => fake.answer({ jsonrpc: '2.0', id: fake.requests().at(-1)?.id, ...body });
  answerLast({ result: { protocol: 1, capabilities } });
  await connecting;
  return { ...fake, answerLast, connecting };
}

describe('앱의 계정 화면 열기 (T463)', () => {
  it('브라우저이거나 앱과 이어졌는지 모르면 부르지 않고 not-in-app이다', async () => {
    for (const kind of ['browser', 'unknown'] as const) {
      await expect(openAppAccount(Promise.resolve<NativeConnection>({ kind }), 'change-password')).resolves.toBe('not-in-app');
    }
  });

  it('앱이 account.open을 알리지 않았으면 부르지 않고 not-in-app이다', async () => {
    const { connecting, requests } = await inApp(['session.renew', 'session.end']);
    await expect(openAppAccount(connecting, 'delete-account')).resolves.toBe('not-in-app');
    expect(requests()).toHaveLength(1);
  });

  it('고른 화면을 보내고 앱의 답을 그대로 돌려준다', async () => {
    for (const [screen, status] of [
      ['change-password', 'completed'],
      ['delete-account', 'cancelled'],
    ] as const) {
      const { connecting, requests, answerLast } = await inApp();
      const opening = openAppAccount(connecting, screen);
      await vi.advanceTimersByTimeAsync(0);
      expect(requests().at(-1)).toMatchObject({ method: 'account.open', params: { screen } });
      answerLast({ result: { status } });
      await expect(opening).resolves.toBe(status);
    }
  });

  it('사람이 화면에 머무는 동안은 시간을 재지 않는다', async () => {
    const { connecting, answerLast } = await inApp();
    const opening = openAppAccount(connecting, 'change-password');
    await vi.advanceTimersByTimeAsync(600_000);
    answerLast({ result: { status: 'cancelled' } });
    await expect(opening).resolves.toBe('cancelled');
  });

  it('앱이 오류로 답하거나 틀린 답을 주면 failed다', async () => {
    for (const body of [{ error: { code: 3, message: 'busy' } }, { result: { status: 'done' } }]) {
      const { connecting, answerLast } = await inApp();
      const opening = openAppAccount(connecting, 'delete-account');
      await vi.advanceTimersByTimeAsync(0);
      answerLast(body);
      await expect(opening).resolves.toBe('failed');
    }
  });
});
