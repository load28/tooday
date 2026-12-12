import { SYNC_CHANGE_EVENT } from '@tooday/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { subscribeTaskEvents } from '@/app/task-events';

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
  vi.unstubAllGlobals();
});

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
