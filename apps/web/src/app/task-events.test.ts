import {
  isEntityId,
  SYNC_ACCOUNT_CHANGED_EVENT,
  SYNC_CHANGE_EVENT,
  SYNC_CONNECTION_PARAM,
  SYNC_EVENTS_PATH,
  SYNC_PING_EVENT,
  SYNC_PING_INTERVAL_MS,
} from '@tooday/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { refreshSession } from '@/app/refresh-session';
import { LONGEST_SILENCE_MS, subscribeTaskEvents } from '@/app/task-events';

vi.mock('@/app/bff-fetch', () => ({
  accountUrl: (path: string, userId: string, params: Record<string, string>) =>
    `${path}?${new URLSearchParams({ account: userId, ...params })}`,
}));
vi.mock('@/app/refresh-session', () => ({ refreshSession: vi.fn(async () => true) }));

class FakeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: FakeEventSource[] = [];
  readyState = FakeEventSource.CONNECTING;
  readonly createdAt = Date.now();
  readonly withCredentials: boolean;
  private readonly listeners = new Map<string, (() => void)[]>();

  constructor(
    readonly url: string,
    { withCredentials = false }: EventSourceInit = {},
  ) {
    this.withCredentials = withCredentials;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: () => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  emit(type: string) {
    if (type === 'open') this.readyState = FakeEventSource.OPEN;
    for (const listener of this.listeners.get(type) ?? []) listener();
  }

  close() {
    this.readyState = FakeEventSource.CLOSED;
  }
}

function latestSource(): FakeEventSource {
  const source = FakeEventSource.instances.at(-1);
  if (!source) throw new Error('EventSource가 열리지 않았다');
  return source;
}

beforeEach(() => {
  FakeEventSource.instances = [];
  vi.stubGlobal('EventSource', FakeEventSource);
});

afterEach(() => {
  vi.mocked(refreshSession).mockReset();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const subscribe = (listeners: Partial<Parameters<typeof subscribeTaskEvents>[0]> = {}) =>
  subscribeTaskEvents({ userId: 'u1', onChange: () => {}, onSessionLost: () => {}, onAccountChanged: () => {}, ...listeners });

async function failLatest() {
  const source = latestSource();
  source.readyState = FakeEventSource.CLOSED;
  source.emit('error');
  await vi.advanceTimersByTimeAsync(0);
}

async function failLatestAndWait() {
  await failLatest();
  await vi.advanceTimersToNextTimerAsync();
}

function connectedAt(): number[] {
  return FakeEventSource.instances.map((source) => source.createdAt);
}

function pendingRefresh() {
  let resolve!: (ok: boolean) => void;
  let reject!: (error: Error) => void;
  vi.mocked(refreshSession).mockReturnValueOnce(
    new Promise<boolean>((onResolve, onReject) => {
      resolve = onResolve;
      reject = onReject;
    }),
  );
  return { resolve, reject };
}

describe('subscribeTaskEvents — 접속마다 변경 신호 한 번', () => {
  it('접속이 열린 것만으로는 부르지 않고, 서버의 변경 신호마다 부른다', () => {
    const listener = vi.fn();
    const stop = subscribe({ onChange: listener });
    const source = latestSource();

    source.emit('open');
    expect(listener).toHaveBeenCalledTimes(0);
    source.emit(SYNC_CHANGE_EVENT);
    expect(listener).toHaveBeenCalledTimes(1);
    source.emit(SYNC_CHANGE_EVENT);
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
  });

  it('브라우저 재접속과 리프레시 뒤 새 연결도 접속 직후 신호 한 번만 부른다', async () => {
    const listener = vi.fn();
    const stop = subscribe({ onChange: listener });
    const first = latestSource();
    first.emit('open');
    first.emit(SYNC_CHANGE_EVENT);

    first.readyState = FakeEventSource.CONNECTING;
    first.emit('error');
    first.emit('open');
    first.emit(SYNC_CHANGE_EVENT);
    expect(listener).toHaveBeenCalledTimes(2);

    first.readyState = FakeEventSource.CLOSED;
    first.emit('error');
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
    const second = latestSource();
    second.emit('open');
    expect(listener).toHaveBeenCalledTimes(2);
    second.emit(SYNC_CHANGE_EVENT);
    expect(listener).toHaveBeenCalledTimes(3);
    stop();
  });
});

describe('subscribeTaskEvents — 계정 (T297)', () => {
  it.each<{ connection: string; reach: () => Promise<void> }>([
    { connection: '처음 붙은', reach: async () => {} },
    { connection: '갱신한 뒤 다시 붙은', reach: () => failLatest() },
    {
      connection: '갱신하지 못해 기다렸다 다시 붙은',
      reach: () => {
        vi.mocked(refreshSession).mockRejectedValueOnce(new Error('503'));
        return failLatestAndWait();
      },
    },
  ])('$connection 연결도 계정을 쿠키와 함께 밝히고, 계정이 바뀌었다는 신호를 받으면 닫고 한 번 알린다', async ({ reach }) => {
    vi.useFakeTimers({ now: 0 });
    const listeners = { onChange: vi.fn(), onSessionLost: vi.fn(), onAccountChanged: vi.fn() };
    subscribe(listeners);
    await reach();
    const connections = FakeEventSource.instances.length;
    const source = latestSource();
    expect(source.withCredentials).toBe(true);
    expect(source.url).toMatch(new RegExp(`^${SYNC_EVENTS_PATH}\\?account=u1&`));
    source.emit(SYNC_ACCOUNT_CHANGED_EVENT);
    expect(source.readyState).toBe(FakeEventSource.CLOSED);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(listeners.onAccountChanged).toHaveBeenCalledTimes(1);
    expect(listeners.onChange).not.toHaveBeenCalled();
    expect(listeners.onSessionLost).not.toHaveBeenCalled();
    expect(FakeEventSource.instances).toHaveLength(connections);
  });
});

const connectionIds = () =>
  FakeEventSource.instances.map(({ url }) => new URL(url, 'https://bff.test').searchParams.get(SYNC_CONNECTION_PARAM) ?? '');

describe('subscribeTaskEvents — 연결 id (T382)', () => {
  it('한 구독은 다시 붙어도 같은 연결 id를 밝히고, 새 구독은 새 id를 쓴다', async () => {
    vi.useFakeTimers({ now: 0 });
    const stop = subscribe();
    await failLatest();
    await failLatestAndWait();
    latestSource().emit('open');
    await vi.advanceTimersByTimeAsync(LONGEST_SILENCE_MS);
    stop();
    subscribe()();

    const ids = connectionIds();
    const [id = '', another = ''] = [ids[0], ids.at(-1)];
    expect(ids).toEqual([id, id, id, id, another]);
    expect([id, another].every(isEntityId)).toBe(true);
    expect(another).not.toBe(id);
  });

  it('HTTPS가 아닌 주소로 열어 crypto.randomUUID가 없어도 연결 id를 밝히고 붙는다', () => {
    const { crypto } = globalThis;
    vi.stubGlobal('crypto', { getRandomValues: (bytes: Uint8Array<ArrayBuffer>) => crypto.getRandomValues(bytes) });
    subscribe();
    subscribe();
    const ids = connectionIds();
    expect(ids.every(isEntityId)).toBe(true);
    expect(new Set(ids).size).toBe(2);
  });
});

describe('subscribeTaskEvents — 다시 붙기', () => {
  it('세션 갱신이 서버 장애로 실패하면 30초에서 두 배씩 60초 상한까지, 매번 새로 뽑은 지터만큼 기다렸다 다시 붙는다', async () => {
    vi.useFakeTimers({ now: 0 });
    vi.spyOn(Math, 'random').mockReturnValueOnce(0.5).mockReturnValueOnce(0.25).mockReturnValueOnce(0.75).mockReturnValue(0.5);
    vi.mocked(refreshSession).mockRejectedValue(new Error('503'));
    const stop = subscribe();

    for (let i = 0; i < 4; i++) await failLatestAndWait();

    expect(connectedAt()).toEqual([0, 15_000, 30_000, 75_000, 105_000]);
    stop();
  });

  it('갱신 뒤 다시 연 연결도 닫히면 멈추지 않고 기다렸다 갱신부터 다시 해 붙는다', async () => {
    vi.useFakeTimers({ now: 0 });
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const listener = vi.fn();
    const stop = subscribe({ onChange: listener });

    for (let i = 0; i < 2; i++) {
      await failLatest();
      await failLatestAndWait();
    }
    latestSource().emit(SYNC_CHANGE_EVENT);

    expect(connectedAt()).toEqual([0, 0, 15_000, 15_000, 45_000]);
    expect(refreshSession).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
  });

  it('연결이 살아나 변경 신호를 받으면 다음 실패는 처음 간격부터 기다린다', async () => {
    vi.useFakeTimers({ now: 0 });
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    vi.mocked(refreshSession).mockRejectedValue(new Error('503'));
    const stop = subscribe();

    await failLatestAndWait();
    await failLatestAndWait();
    latestSource().emit(SYNC_CHANGE_EVENT);
    await failLatestAndWait();

    expect(connectedAt()).toEqual([0, 15_000, 45_000, 60_000]);
    stop();
  });

  it('재접속 대기만 받고 닫힌 연결은 브라우저에 맡긴다: 갱신하지 않고, 변경으로도 살아난 것으로도 보지 않는다 (T334)', async () => {
    vi.useFakeTimers({ now: 0 });
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    vi.mocked(refreshSession).mockRejectedValue(new Error('503'));
    const listener = vi.fn();
    const stop = subscribe({ onChange: listener });

    await failLatestAndWait();
    for (let i = 0; i < 3; i++) {
      latestSource().emit('open');
      latestSource().readyState = FakeEventSource.CONNECTING;
      latestSource().emit('error');
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(listener).not.toHaveBeenCalled();
    await failLatestAndWait();

    expect(connectedAt()).toEqual([0, 15_000, 45_000]);
    stop();
  });

  it('구독을 끝내면 기다리던 재접속을 취소한다', async () => {
    vi.useFakeTimers({ now: 0 });
    vi.mocked(refreshSession).mockRejectedValue(new Error('503'));
    const stop = subscribe();
    const source = latestSource();
    source.readyState = FakeEventSource.CLOSED;
    source.emit('error');
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);

    stop();

    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it.each([
    ['실패', (refresh: ReturnType<typeof pendingRefresh>) => refresh.reject(new Error('503'))],
    ['성공', (refresh: ReturnType<typeof pendingRefresh>) => refresh.resolve(true)],
  ])('세션 갱신이 끝나기 전에 구독을 끝내면 갱신이 %s해도 다시 붙지 않는다', async (_, settle) => {
    vi.useFakeTimers({ now: 0 });
    const refresh = pendingRefresh();
    const stop = subscribe();
    const source = latestSource();
    source.readyState = FakeEventSource.CLOSED;
    source.emit('error');

    stop();
    settle(refresh);
    await vi.advanceTimersByTimeAsync(0);

    expect(vi.getTimerCount()).toBe(0);
    expect(FakeEventSource.instances).toHaveLength(1);
  });
});

describe('subscribeTaskEvents — 소식이 끊긴 연결 (T379)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
  });

  it('핑도 신호도 오지 않으면 그 연결을 닫고 새로 붙는다', async () => {
    const stop = subscribe();
    latestSource().emit('open');
    await vi.advanceTimersByTimeAsync(125_000);
    expect(connectedAt()).toEqual([0, 62_500, 125_000]);
    expect(FakeEventSource.instances.map(({ readyState }) => readyState)).toEqual([
      FakeEventSource.CLOSED,
      FakeEventSource.CLOSED,
      FakeEventSource.CONNECTING,
    ]);
    expect(refreshSession).not.toHaveBeenCalled();
    stop();
  });

  it.each([
    ['연결이 열렸다는', 'open'],
    ['핑', SYNC_PING_EVENT],
    ['변경', SYNC_CHANGE_EVENT],
    ['브라우저가 스스로 다시 붙는 중이라는', 'error'],
  ])('%s 소식마다 처음부터 다시 기다린다', async (_, sign) => {
    const stop = subscribe();
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(SYNC_PING_INTERVAL_MS * 2);
      latestSource().emit(sign);
    }
    expect(connectedAt()).toEqual([0]);
    await vi.advanceTimersByTimeAsync(LONGEST_SILENCE_MS);
    expect(FakeEventSource.instances).toHaveLength(2);
    stop();
  });

  it('핑은 변경으로도, 실패가 이어지던 연결이 살아난 것으로도 보지 않는다', async () => {
    vi.mocked(refreshSession).mockRejectedValue(new Error('503'));
    const listener = vi.fn();
    const stop = subscribe({ onChange: listener });
    await failLatestAndWait();
    latestSource().emit(SYNC_PING_EVENT);
    await failLatestAndWait();
    expect(connectedAt()).toEqual([0, 15_000, 45_000]);
    expect(listener).not.toHaveBeenCalled();
    stop();
  });

  it('닫힌 연결의 세션 갱신을 기다리는 동안은 새로 붙지 않는다', async () => {
    const refresh = pendingRefresh();
    const stop = subscribe();
    await failLatest();
    await vi.advanceTimersByTimeAsync(LONGEST_SILENCE_MS * 2);
    expect(FakeEventSource.instances).toHaveLength(1);
    refresh.resolve(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(connectedAt()).toEqual([0, LONGEST_SILENCE_MS * 2]);
    stop();
  });

  it('구독을 끝내면 새로 붙지 않는다', async () => {
    const stop = subscribe();
    latestSource().emit('open');
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});
