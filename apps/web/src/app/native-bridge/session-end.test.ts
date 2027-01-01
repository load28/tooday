import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type NativeConnection, startNativeConnection } from '@/app/native-bridge/connection';
import { NATIVE_TIMEOUTS_MS } from '@/app/native-bridge/protocol';
import { endAppSession } from '@/app/native-bridge/session-end';
import { fakeTransport } from '@/app/native-bridge/transport.fixture';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

async function inApp(capabilities: string[] = ['session.renew', 'session.end']) {
  const fake = fakeTransport();
  const connecting = startNativeConnection(fake.transport);
  const answerLast = (body: object) => fake.answer({ jsonrpc: '2.0', id: fake.requests().at(-1)?.id, ...body });
  answerLast({ result: { protocol: 1, capabilities } });
  await connecting;
  return { ...fake, answerLast, end: () => endAppSession(connecting) };
}

describe('앱에 로그아웃 알리기 (T435)', () => {
  it('브라우저면 알리지 않고 not-in-app이다', async () => {
    await expect(endAppSession(Promise.resolve<NativeConnection>({ kind: 'browser' }))).resolves.toBe('not-in-app');
  });

  it('앱과 이어졌는지 모르면 unknown이다', async () => {
    await expect(endAppSession(Promise.resolve<NativeConnection>({ kind: 'unknown' }))).resolves.toBe('unknown');
  });

  it('앱이 session.end를 알리지 않았으면 부르지 않고 not-in-app이다', async () => {
    const { end, requests } = await inApp(['session.renew']);
    await expect(end()).resolves.toBe('not-in-app');
    expect(requests()).toHaveLength(1);
  });

  it('앱에 session.end를 보내고 답을 받으면 ended다', async () => {
    const { end, requests, answerLast } = await inApp();
    const ending = end();
    await vi.advanceTimersByTimeAsync(0);
    expect(requests().at(-1)).toMatchObject({ method: 'session.end', params: {} });
    answerLast({ result: { status: 'ended' } });
    await expect(ending).resolves.toBe('ended');
  });

  it('앱이 오류로 답해도 웹은 로그아웃했으므로 ended다', async () => {
    const { end, answerLast } = await inApp();
    const ending = end();
    await vi.advanceTimersByTimeAsync(0);
    answerLast({ error: { code: -32000, message: 'failed' } });
    await expect(ending).resolves.toBe('ended');
  });

  it('제한 시간 안에 답이 없어도 ended다', async () => {
    const { end } = await inApp();
    const ending = end();
    await vi.advanceTimersByTimeAsync(NATIVE_TIMEOUTS_MS['session.end']);
    await expect(ending).resolves.toBe('ended');
  });
});
