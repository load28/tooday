import { SYNC_CHANGE_EVENT } from '@tooday/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { subscribeTaskEvents } from '@/app/task-events';
import { refreshSession } from '@/app/trpc';

vi.mock('@/app/trpc', () => ({
  bffUrl: (path: string) => path,
  refreshSession: vi.fn(async () => true),
}));

class FakeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: FakeEventSource[] = [];
  readyState = FakeEventSource.CONNECTING;
  readonly createdAt = Date.now();
  private readonly listeners = new Map<string, (() => void)[]>();

  constructor(readonly url: string) {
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

async function failLatestAndWait() {
  const source = latestSource();
  source.readyState = FakeEventSource.CLOSED;
  source.emit('error');
  await vi.advanceTimersByTimeAsync(0);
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
    const stop = subscribeTaskEvents(listener, () => {});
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
    const stop = subscribeTaskEvents(listener, () => {});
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

describe('subscribeTaskEvents — 다시 붙기', () => {
  it('세션 갱신이 서버 장애로 실패하면 30초에서 두 배씩 60초 상한까지, 매번 새로 뽑은 지터만큼 기다렸다 다시 붙는다', async () => {
    vi.useFakeTimers({ now: 0 });
    vi.spyOn(Math, 'random').mockReturnValueOnce(0.5).mockReturnValueOnce(0.25).mockReturnValueOnce(0.75).mockReturnValue(0.5);
    vi.mocked(refreshSession).mockRejectedValue(new Error('503'));
    const stop = subscribeTaskEvents(
      () => {},
      () => {},
    );

    for (let i = 0; i < 4; i++) await failLatestAndWait();

    expect(connectedAt()).toEqual([0, 15_000, 30_000, 75_000, 105_000]);
    stop();
  });

  it('갱신 뒤 다시 연 연결도 닫히면 멈추지 않고 기다렸다 갱신부터 다시 해 붙는다', async () => {
    vi.useFakeTimers({ now: 0 });
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const listener = vi.fn();
    const stop = subscribeTaskEvents(listener, () => {});

    for (let i = 0; i < 4; i++) await failLatestAndWait();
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
    const stop = subscribeTaskEvents(
      () => {},
      () => {},
    );

    await failLatestAndWait();
    await failLatestAndWait();
    latestSource().emit(SYNC_CHANGE_EVENT);
    await failLatestAndWait();

    expect(connectedAt()).toEqual([0, 15_000, 45_000, 60_000]);
    stop();
  });

  it('구독을 끝내면 기다리던 재접속을 취소한다', async () => {
    vi.useFakeTimers({ now: 0 });
    vi.mocked(refreshSession).mockRejectedValue(new Error('503'));
    const stop = subscribeTaskEvents(
      () => {},
      () => {},
    );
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
    const stop = subscribeTaskEvents(
      () => {},
      () => {},
    );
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
