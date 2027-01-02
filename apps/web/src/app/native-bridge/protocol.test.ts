import { readFileSync } from 'node:fs';
import { type NativeMethod, type NativeParams, nativeMethods, nativeRequestSchema, webToNativeEventSchema } from '@tooday/shared';
import * as v from 'valibot';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createNativeBridge,
  NativeCallError,
  NativeClosedError,
  NativeProtocolError,
  NativeTimeoutError,
} from '@/app/native-bridge/protocol';
import { fakeTransport } from '@/app/native-bridge/transport.fixture';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const methodSchema = v.picklist(Object.keys(nativeMethods) as NativeMethod[]);
const messageSchema = v.record(v.string(), v.unknown());
const examplesSchema = v.object({
  tolerated: v.object({
    answers: v.array(v.object({ reason: v.string(), method: methodSchema, message: messageSchema })),
  }),
  rejected: v.object({ answers: v.array(v.object({ reason: v.string(), message: messageSchema })) }),
});
const examples = v.parse(
  examplesSchema,
  JSON.parse(readFileSync(new URL('../../../../../packages/shared/src/native-bridge.examples.json', import.meta.url), 'utf8')),
);

const paramsOf: { [M in NativeMethod]: NativeParams<M> } = {
  initialize: { protocol: 1 },
  'session.renew': {},
  'session.end': {},
  'account.open': { screen: 'change-password' },
};

function outcome(promise: Promise<unknown>) {
  const seen: { status: 'pending' | 'fulfilled' | 'rejected'; value?: unknown } = { status: 'pending' };
  promise.then(
    (value) => Object.assign(seen, { status: 'fulfilled', value }),
    (value: unknown) => Object.assign(seen, { status: 'rejected', value }),
  );
  return seen;
}

function setup() {
  const fake = fakeTransport();
  const bridge = createNativeBridge(fake.transport);
  const idAt = (index: number) => fake.requests()[index]?.id;
  return { ...fake, bridge, idAt };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('call (T423)', () => {
  it('보낸 글이 요청 계약에 남김없이 맞고 id는 UUID다', () => {
    const { bridge, sent } = setup();

    void bridge.call('account.open', { screen: 'delete-account' });

    const message: unknown = JSON.parse(sent[0] ?? '');
    expect(v.parse(nativeRequestSchema, message)).toStrictEqual(message);
    expect(message).toStrictEqual({
      jsonrpc: '2.0',
      id: expect.stringMatching(UUID),
      method: 'account.open',
      params: { screen: 'delete-account' },
    });
  });

  it('요청마다 다른 id를 쓴다', () => {
    const { bridge, idAt } = setup();

    void bridge.call('session.renew', {});
    void bridge.call('session.renew', {});

    expect(idAt(0)).not.toBe(idAt(1));
  });

  it('두 요청에 답이 거꾸로 와도 각자 자기 id의 답으로 풀린다', async () => {
    const { bridge, answer, idAt } = setup();
    const first = bridge.call('session.renew', {});
    const second = bridge.call('session.renew', {});

    answer({ jsonrpc: '2.0', id: idAt(1), result: { status: 'signed-out' } });
    answer({ jsonrpc: '2.0', id: idAt(0), result: { status: 'renewed' } });

    await expect(first).resolves.toEqual({ status: 'renewed' });
    await expect(second).resolves.toEqual({ status: 'signed-out' });
  });

  it('error 답은 code를 지닌 NativeCallError로 거절한다', async () => {
    const { bridge, answer, idAt } = setup();
    const opening = bridge.call('account.open', { screen: 'change-password' });

    answer({ jsonrpc: '2.0', id: idAt(0), error: { code: 3, message: 'Already open' } });

    const error = await opening.catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(NativeCallError);
    expect(error).toHaveProperty('code', 3);
  });

  it('result가 메서드의 스키마에 맞지 않으면 NativeProtocolError로 거절한다', async () => {
    const { bridge, answer, idAt } = setup();
    const renewing = bridge.call('session.renew', {});

    answer({ jsonrpc: '2.0', id: idAt(0), result: { status: 'completed' } });

    await expect(renewing).rejects.toBeInstanceOf(NativeProtocolError);
  });

  it('JSON이 아닌 글과 모르는 id의 답은 버리고 계속 기다린다', async () => {
    const { bridge, answer, idAt } = setup();
    const renewing = outcome(bridge.call('session.renew', {}));

    answer('{ not json');
    answer({ jsonrpc: '2.0', id: crypto.randomUUID(), result: { status: 'signed-out' } });
    answer({ jsonrpc: '2.0', id: crypto.randomUUID(), error: { code: 2, message: 'Permission denied' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(renewing.status).toBe('pending');

    answer({ jsonrpc: '2.0', id: idAt(0), result: { status: 'renewed' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(renewing).toEqual({ status: 'fulfilled', value: { status: 'renewed' } });
  });

  it('한 번 풀린 요청에 같은 id의 답이 또 와도 바뀌지 않는다', async () => {
    const { bridge, answer, idAt } = setup();
    const renewing = bridge.call('session.renew', {});

    answer({ jsonrpc: '2.0', id: idAt(0), result: { status: 'renewed' } });
    answer({ jsonrpc: '2.0', id: idAt(0), error: { code: 3, message: 'Already open' } });

    await expect(renewing).resolves.toEqual({ status: 'renewed' });
  });

  it('보내기가 던지면 그 오류로 거절한다', async () => {
    const { bridge, transport } = setup();
    const failure = new TypeError('postMessage failed');
    transport.send.mockImplementationOnce(() => {
      throw failure;
    });

    await expect(bridge.call('session.renew', {})).rejects.toBe(failure);
  });
});

describe('예시 JSON의 답 (T423)', () => {
  it.each(examples.rejected.answers)('받지 않는 답은 성공으로 풀리지 않는다: $reason', async ({ message }) => {
    const { bridge, answer, idAt } = setup();
    const renewing = outcome(bridge.call('session.renew', {}));

    answer(typeof message.id === 'string' ? { ...message, id: idAt(0) } : message);
    await vi.advanceTimersByTimeAsync(0);

    expect(renewing.status).not.toBe('fulfilled');
    if (typeof message.id === 'string') expect(renewing.value).toBeInstanceOf(NativeProtocolError);
  });

  it.each(examples.tolerated.answers)('너그럽게 받는 답은 계약대로 풀린다: $reason', async ({ method, message }) => {
    const { bridge, answer, idAt } = setup();
    const calling = outcome(bridge.call(method, paramsOf[method]));

    answer({ ...message, id: idAt(0) });
    await vi.advanceTimersByTimeAsync(0);

    if ('error' in message) {
      expect(calling.status).toBe('rejected');
      expect(calling.value).toBeInstanceOf(NativeCallError);
    } else {
      expect(calling.status).toBe('fulfilled');
      expect(calling.value).toEqual(v.parse(nativeMethods[method].result, message.result));
    }
  });
});

describe('시간 제한 (T423)', () => {
  it.each([
    { method: 'initialize', limitMs: 5_000 },
    { method: 'session.renew', limitMs: 15_000 },
    { method: 'session.end', limitMs: 5_000 },
  ] as const)('$limitMs ms가 되면 NativeTimeoutError로 거절하고, 그 뒤의 답은 버린다: $method', async ({ method, limitMs }) => {
    const { bridge, answer, idAt } = setup();
    const calling = outcome(bridge.call(method, paramsOf[method]));

    await vi.advanceTimersByTimeAsync(limitMs - 1);
    expect(calling.status).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    expect(calling.status).toBe('rejected');
    expect(calling.value).toBeInstanceOf(NativeTimeoutError);

    answer({ jsonrpc: '2.0', id: idAt(0), result: { status: 'renewed' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(calling.value).toBeInstanceOf(NativeTimeoutError);
  });

  it('account.open은 10분이 지나도 기다리고, 그 뒤의 답으로 풀린다', async () => {
    const { bridge, answer, idAt } = setup();
    const opening = outcome(bridge.call('account.open', { screen: 'delete-account' }));

    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(opening.status).toBe('pending');
    expect(vi.getTimerCount()).toBe(0);

    answer({ jsonrpc: '2.0', id: idAt(0), result: { status: 'cancelled' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(opening).toEqual({ status: 'fulfilled', value: { status: 'cancelled' } });
  });

  it('제때 온 답은 시간 제한을 걷어 낸다', async () => {
    const { bridge, answer, idAt } = setup();
    const renewing = bridge.call('session.renew', {});

    answer({ jsonrpc: '2.0', id: idAt(0), result: { status: 'renewed' } });

    await expect(renewing).resolves.toEqual({ status: 'renewed' });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('close (T423)', () => {
  it('듣기를 떼고 기다리던 요청을 NativeClosedError로 거절한다', async () => {
    const { bridge, answer, idAt, listening } = setup();
    const renewing = outcome(bridge.call('session.renew', {}));
    const opening = outcome(bridge.call('account.open', { screen: 'change-password' }));

    bridge.close();
    answer({ jsonrpc: '2.0', id: idAt(0), result: { status: 'renewed' } });
    await vi.advanceTimersByTimeAsync(0);

    expect(listening()).toBe(0);
    expect(renewing.value).toBeInstanceOf(NativeClosedError);
    expect(opening.value).toBeInstanceOf(NativeClosedError);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('닫은 뒤의 요청은 보내지 않고 NativeClosedError로 거절한다', async () => {
    const { bridge, sent } = setup();
    bridge.close();

    await expect(bridge.call('session.renew', {})).rejects.toBeInstanceOf(NativeClosedError);
    expect(sent).toEqual([]);
  });
});

describe('notify (T423)', () => {
  it('이벤트를 id 없이 빈 params로 보낸다', () => {
    const { bridge, sent } = setup();

    bridge.notify('initialized', {});

    const message: unknown = JSON.parse(sent[0] ?? '');
    expect(v.parse(webToNativeEventSchema, message)).toStrictEqual(message);
    expect(message).toStrictEqual({ jsonrpc: '2.0', method: 'initialized', params: {} });
  });

  it('이벤트의 params를 실어 보내고, 계약과 다른 params는 컴파일되지 않는다 (T474)', () => {
    const { bridge, sent } = setup();

    bridge.notify('chrome.changed', { tab: 'today', sheetOpen: false, canGoBack: true });
    // @ts-expect-error
    bridge.notify('chrome.changed', {});
    // @ts-expect-error
    bridge.notify('chrome.changed');
    // @ts-expect-error
    bridge.notify('cookies.changed', { any: 1 });

    expect(JSON.parse(sent[0] ?? '')).toStrictEqual({
      jsonrpc: '2.0',
      method: 'chrome.changed',
      params: { tab: 'today', sheetOpen: false, canGoBack: true },
    });
  });
});
