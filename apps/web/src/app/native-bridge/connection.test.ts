import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startNativeConnection } from '@/app/native-bridge/connection';
import { detectNativeTransport } from '@/app/native-bridge/transport';
import { fakeTransport } from '@/app/native-bridge/transport.fixture';
import { announceCookiesChanged } from '@/app/session-cookies';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function connect() {
  const fake = fakeTransport();
  const connecting = startNativeConnection(fake.transport);
  const reply = (body: object) => fake.answer({ jsonrpc: '2.0', id: fake.requests()[0]?.id, ...body });
  return { ...fake, connecting, reply };
}

describe('연결 (T423)', () => {
  it('전송 계층이 없으면 아무것도 보내거나 받지 않고 바로 browser다', async () => {
    const browser = Object.assign(new EventTarget(), { addEventListener: vi.fn(), removeEventListener: vi.fn() });

    await expect(startNativeConnection(detectNativeTransport(browser))).resolves.toEqual({ kind: 'browser' });
    expect(browser.addEventListener).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('부르는 즉시 initialize를 한 번, 지금 프로토콜로 보낸다', () => {
    const { requests, transport } = connect();

    expect(requests()).toEqual([{ jsonrpc: '2.0', id: expect.any(String), method: 'initialize', params: { protocol: 1 } }]);
    expect(transport.listen).toHaveBeenCalledOnce();
  });

  it('정상 답이면 app이고, 능력은 아는 이름만 남기며 계속 듣는다', async () => {
    const { connecting, reply, requests, listening } = connect();

    reply({ result: { protocol: 1, capabilities: ['session.renew', 'future.method', 'initialize'] } });

    const connection = await connecting;
    expect(connection).toMatchObject({ kind: 'app', capabilities: new Set(['session.renew']) });
    expect(requests()).toHaveLength(1);
    expect(listening()).toBe(1);
  });

  it('답에 실린 첫 탭바 높이를 남기고, 없으면 남기지 않는다 (T475)', async () => {
    const withHeight = connect();
    withHeight.reply({ result: { protocol: 1, capabilities: [], tabBarHeight: 49 } });
    await expect(withHeight.connecting).resolves.toMatchObject({ kind: 'app', tabBarHeight: 49 });

    const without = connect();
    without.reply({ result: { protocol: 1, capabilities: [] } });
    expect(await without.connecting).not.toHaveProperty('tabBarHeight');

    const wrong = connect();
    wrong.reply({ result: { protocol: 1, capabilities: [], tabBarHeight: -1 } });
    await expect(wrong.connecting).resolves.toEqual({ kind: 'unknown' });
  });

  it('app의 브리지로 이어서 부를 수 있다', async () => {
    const { connecting, reply, answer, requests } = connect();
    reply({ result: { protocol: 1, capabilities: ['session.renew'] } });
    const connection = await connecting;
    if (connection.kind !== 'app') throw new Error(`app이 아니다: ${connection.kind}`);

    const renewing = connection.bridge.call('session.renew', {});
    answer({ jsonrpc: '2.0', id: requests()[1]?.id, result: { status: 'renewed' } });

    await expect(renewing).resolves.toEqual({ status: 'renewed' });
  });

  it.each([
    { when: '프로토콜이 다르다', body: { result: { protocol: 2, capabilities: ['session.renew'] } } },
    { when: '오류로 답한다', body: { error: { code: -32601, message: 'Method not found' } } },
    { when: '답이 계약에 맞지 않는다', body: { result: { protocol: 1 } } },
  ])('unknown이고 듣기를 뗀다: $when', async ({ body }) => {
    const { connecting, reply, listening } = connect();

    reply(body);

    await expect(connecting).resolves.toEqual({ kind: 'unknown' });
    expect(listening()).toBe(0);
  });

  it('5초 안에 답이 없으면 unknown이고 듣기를 뗀다', async () => {
    const { connecting, listening } = connect();
    const settled = vi.fn();
    void connecting.then(settled);

    await vi.advanceTimersByTimeAsync(4_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledExactlyOnceWith({ kind: 'unknown' });
    expect(listening()).toBe(0);
  });

  it('보내기가 던져도 거절하지 않고 unknown이다', async () => {
    const fake = fakeTransport();
    fake.transport.send.mockImplementationOnce(() => {
      throw new TypeError('postMessage failed');
    });

    await expect(startNativeConnection(fake.transport)).resolves.toEqual({ kind: 'unknown' });
    expect(fake.listening()).toBe(0);
  });
});

describe('쿠키가 바뀐 것을 앱에 알린다 (T457)', () => {
  it('앱과 이어지면 그때부터 cookies.changed를 보낸다', async () => {
    const { connecting, reply, sent } = connect();
    announceCookiesChanged();
    expect(sent).toHaveLength(1);
    reply({ result: { protocol: 1, capabilities: [] } });
    await connecting;
    announceCookiesChanged();
    expect(sent).toHaveLength(2);
    expect(JSON.parse(sent[1] ?? '')).toEqual({ jsonrpc: '2.0', method: 'cookies.changed', params: {} });
  });

  it('앱과 이어지지 못하면 보내지 않는다', async () => {
    const { connecting, reply, sent } = connect();
    reply({ result: { protocol: 2, capabilities: [] } });
    await expect(connecting).resolves.toEqual({ kind: 'unknown' });
    announceCookiesChanged();
    expect(sent).toHaveLength(1);
  });
});
