import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChangeFeed } from '@/entities/task/change-feed';
import { AccountChangedError } from '@/entities/task/ports';

const LAST = { hasMore: false };

function setup() {
  let open = true;
  let signal = () => {};
  const unsubscribe = vi.fn();
  const readPage = vi.fn(async () => LAST);
  const subscribe = vi.fn((onSignal: () => void) => {
    signal = onSignal;
    return unsubscribe;
  });
  const onPulled = vi.fn();
  const feed = createChangeFeed({ canPull: () => open, subscribe, readPage, onPulled });
  return {
    feed,
    readPage,
    onPulled,
    subscribe,
    unsubscribe,
    signal: () => signal(),
    close: () => {
      open = false;
    },
    reopen: () => {
      open = true;
    },
  };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(1);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('createChangeFeed', () => {
  it('당길 수 있을 때 한 번만 구독하고, 구독만으로는 당기지 않으며 신호가 오면 당긴다 (T409)', async () => {
    const { feed, readPage, subscribe, signal, close, reopen } = setup();
    close();
    feed.connect();
    expect(subscribe).not.toHaveBeenCalled();

    reopen();
    feed.connect();
    feed.connect();
    await settle();

    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(readPage).not.toHaveBeenCalled();

    signal();
    await settle();
    expect(readPage).toHaveBeenCalledTimes(1);
  });

  it('남은 쪽이 있으면 이어서 읽고, 읽는 중에 온 신호는 하나로 모아 한 번 더 읽는다', async () => {
    const { feed, readPage, onPulled, signal } = setup();
    readPage.mockResolvedValueOnce({ hasMore: true });
    readPage.mockImplementationOnce(async () => {
      signal();
      signal();
      return LAST;
    });
    feed.connect();
    signal();
    await settle();
    expect(readPage).toHaveBeenCalledTimes(3);
    expect(onPulled).toHaveBeenCalledTimes(1);
  });

  it.each([
    { how: '성공해도', answer: async () => LAST },
    { how: '실패해도', answer: () => Promise.reject(new Error('503')) },
  ])('당기기가 $how 끝났다고 한 번 알린다 (T306)', async ({ answer }) => {
    const { feed, readPage, onPulled } = setup();
    readPage.mockImplementationOnce(answer);
    await feed.pull().catch(() => {});
    expect(onPulled).toHaveBeenCalledTimes(1);
  });

  it('도는 중에 부른 pull은 그 부름 뒤에 읽은 쪽까지 기다린다', async () => {
    const { feed, readPage } = setup();
    const pages: Array<(page: typeof LAST) => void> = [];
    readPage.mockImplementation(() => new Promise((resolve) => pages.push(resolve)));
    const done = vi.fn();
    void feed.pull();
    void feed.pull().then(done);

    pages[0]?.(LAST);
    await settle();
    expect(readPage).toHaveBeenCalledTimes(2);
    expect(done).not.toHaveBeenCalled();

    pages[1]?.(LAST);
    await settle();
    expect(readPage).toHaveBeenCalledTimes(2);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('읽는 중에 당길 수 없게 되면 남은 쪽이 있어도 멈춘다', async () => {
    const { feed, readPage, close } = setup();
    readPage.mockImplementationOnce(async () => {
      close();
      return { hasMore: true };
    });
    await feed.pull();
    await feed.pull();
    expect(readPage).toHaveBeenCalledTimes(1);
  });

  it('읽는 중에 당길 수 없게 되면 실패해도 알리거나 다시 시도하지 않는다', async () => {
    const { feed, readPage, signal, close } = setup();
    readPage.mockImplementationOnce(async () => {
      close();
      throw new Error('끊김');
    });
    feed.connect();
    signal();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(readPage).toHaveBeenCalledTimes(1);
    expect(feed.error.get()).toBeNull();
  });

  it('실패를 알리고 3초부터 30초까지 늘려 다시 시도하며, 성공하면 오류를 지우고 처음 간격으로 되돌린다', async () => {
    const { feed, readPage, signal } = setup();
    const failure = new Error('실패');
    readPage.mockRejectedValue(failure);
    feed.connect();
    signal();
    await settle();
    expect(feed.error.get()).toBe(failure);

    for (const delayMs of [3000, 6000, 12_000, 24_000, 30_000, 30_000]) {
      readPage.mockClear();
      await vi.advanceTimersByTimeAsync(delayMs - 1);
      expect(readPage).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(readPage).toHaveBeenCalledTimes(1);
    }

    readPage.mockResolvedValue(LAST);
    signal();
    await settle();
    expect(feed.error.get()).toBeNull();

    readPage.mockClear();
    readPage.mockRejectedValue(failure);
    signal();
    await vi.advanceTimersByTimeAsync(2999);
    expect(readPage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(readPage).toHaveBeenCalledTimes(2);
  });

  it('계정이 바뀌어 거절되면 알리되 스스로 다시 시도하지 않고, 다음 신호에는 다시 당긴다 (T297)', async () => {
    const { feed, readPage, signal } = setup();
    const accountChanged = new AccountChangedError();
    readPage.mockRejectedValue(accountChanged);
    feed.connect();
    signal();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(readPage).toHaveBeenCalledTimes(1);
    expect(feed.error.get()).toBe(accountChanged);

    signal();
    await settle();
    expect(readPage).toHaveBeenCalledTimes(2);
  });

  it('재시도를 기다리는 중에 온 신호가 실패하면 마지막 실패를 남기고, 재시도는 하나다', async () => {
    const { feed, readPage, signal } = setup();
    const last = new Error('마지막 실패');
    readPage.mockRejectedValueOnce(new Error('첫 실패')).mockRejectedValue(last);
    feed.connect();
    signal();
    await settle();
    signal();
    await settle();
    expect(feed.error.get()).toBe(last);
    readPage.mockClear();
    await vi.advanceTimersByTimeAsync(3000);
    expect(readPage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5999);
    expect(readPage).toHaveBeenCalledTimes(1);
  });

  it('직접 부른 pull의 실패는 부른 쪽에만 알린다', async () => {
    const { feed, readPage } = setup();
    const failure = new Error('실패');
    readPage.mockRejectedValue(failure);
    await expect(feed.pull()).rejects.toBe(failure);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(readPage).toHaveBeenCalledTimes(1);
    expect(feed.error.get()).toBeNull();
  });

  it('끊으면 구독과 재시도와 오류를 지우고, 다시 이으면 처음부터 시작한다', async () => {
    const { feed, readPage, subscribe, unsubscribe, signal } = setup();
    readPage.mockRejectedValue(new Error('실패'));
    feed.connect();
    signal();
    await settle();

    feed.disconnect();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(feed.error.get()).toBeNull();
    readPage.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(readPage).not.toHaveBeenCalled();

    feed.connect();
    expect(subscribe).toHaveBeenCalledTimes(2);
    signal();
    await vi.advanceTimersByTimeAsync(3000);
    expect(readPage).toHaveBeenCalledTimes(2);
  });
});
