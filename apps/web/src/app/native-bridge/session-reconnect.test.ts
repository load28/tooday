import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type NativeConnection, startNativeConnection } from '@/app/native-bridge/connection';
import { NATIVE_TIMEOUTS_MS } from '@/app/native-bridge/protocol';
import { createSessionReconnect } from '@/app/native-bridge/session-reconnect';
import { fakeTransport } from '@/app/native-bridge/transport.fixture';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

async function inApp(capabilities: string[] = ['session.renew']) {
  const fake = fakeTransport();
  const connecting = startNativeConnection(fake.transport);
  const answerLast = (body: object) => fake.answer({ jsonrpc: '2.0', id: fake.requests().at(-1)?.id, ...body });
  answerLast({ result: { protocol: 1, capabilities } });
  await connecting;
  return { ...fake, answerLast, reconnect: createSessionReconnect(connecting) };
}

describe('세션 잇기 (T432)', () => {
  it('브라우저면 앱에 묻지 않고 not-in-app이다', async () => {
    const reconnect = createSessionReconnect(Promise.resolve<NativeConnection>({ kind: 'browser' }));
    await expect(reconnect()).resolves.toBe('not-in-app');
  });

  it('앱과 이어졌는지 모르면 unknown이다', async () => {
    const reconnect = createSessionReconnect(Promise.resolve<NativeConnection>({ kind: 'unknown' }));
    await expect(reconnect()).resolves.toBe('unknown');
  });

  it('앱이 session.renew를 알리지 않았으면 부르지 않고 not-in-app이다', async () => {
    const { reconnect, requests } = await inApp([]);
    await expect(reconnect()).resolves.toBe('not-in-app');
    expect(requests()).toHaveLength(1);
  });

  it.each(['renewed', 'signed-out'] as const)('앱의 답 %s를 그대로 돌려준다', async (status) => {
    const { reconnect, requests, answerLast } = await inApp();
    const reconnecting = reconnect();
    await vi.advanceTimersByTimeAsync(0);
    expect(requests().at(-1)).toMatchObject({ method: 'session.renew', params: {} });
    answerLast({ result: { status } });
    await expect(reconnecting).resolves.toBe(status);
  });

  it('앱이 오류로 답하면 unknown이다', async () => {
    const { reconnect, answerLast } = await inApp();
    const reconnecting = reconnect();
    await vi.advanceTimersByTimeAsync(0);
    answerLast({ error: { code: -32001, message: 'unavailable' } });
    await expect(reconnecting).resolves.toBe('unknown');
  });

  it('앱이 메서드가 없다고 답하면 능력이 없는 것으로 보고 not-in-app이다', async () => {
    const { reconnect, answerLast } = await inApp();
    const reconnecting = reconnect();
    await vi.advanceTimersByTimeAsync(0);
    answerLast({ error: { code: -32601, message: 'method not found' } });
    await expect(reconnecting).resolves.toBe('not-in-app');
  });

  it('앱이 답하지 않으면 제한 시간 뒤 unknown이다', async () => {
    const { reconnect } = await inApp();
    const reconnecting = reconnect();
    await vi.advanceTimersByTimeAsync(NATIVE_TIMEOUTS_MS['session.renew']);
    await expect(reconnecting).resolves.toBe('unknown');
  });

  it('동시에 부르면 앱에 한 번만 묻고, 끝난 뒤에는 다시 묻는다', async () => {
    const { reconnect, requests, answerLast } = await inApp();
    const first = reconnect();
    const second = reconnect();
    await vi.advanceTimersByTimeAsync(0);
    expect(requests().filter(({ method }) => method === 'session.renew')).toHaveLength(1);
    answerLast({ result: { status: 'renewed' } });
    expect(await Promise.all([first, second])).toEqual(['renewed', 'renewed']);

    const third = reconnect();
    await vi.advanceTimersByTimeAsync(0);
    expect(requests().filter(({ method }) => method === 'session.renew')).toHaveLength(2);
    answerLast({ result: { status: 'signed-out' } });
    await expect(third).resolves.toBe('signed-out');
  });
});
