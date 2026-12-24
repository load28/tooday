// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readToday, useToday } from '@/shared/today';

const at = (day: number, hour: number, minute = 0) => new Date(2026, 8, day, hour, minute);
const step = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const show = (visibilityState: DocumentVisibilityState) =>
  act(async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibilityState);
    document.dispatchEvent(new Event('visibilitychange'));
  });

beforeEach(() => {
  vi.useFakeTimers({ now: at(16, 23, 50) });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function openOn(openedOn: string, prepare = vi.fn(async (_day: string) => {})) {
  const { result, unmount } = renderHook(() => useToday(openedOn, prepare));
  await step(0);
  return { today: () => result.current, prepare, unmount };
}

describe('readToday (T358)', () => {
  it('서버에서 읽으면 틀린 날짜 대신 오류를 낸다', () => {
    expect(readToday()).toBe('2026-09-16');
    vi.stubGlobal('window', undefined);
    expect(readToday).toThrow('ssr: false');
  });
});

describe('useToday (T358)', () => {
  it('보고 있는 화면은 자정이 지나면 1분 안에 새 날로 옮기고, 다음 날에도 이어진다', async () => {
    const { today, prepare } = await openOn('2026-09-16');
    await step(10 * 60_000 - 1);
    expect(today()).toBe('2026-09-16');
    await step(1);
    expect(today()).toBe('2026-09-17');

    await step(24 * 60 * 60_000 - 1);
    expect(today()).toBe('2026-09-17');
    await step(1);
    expect(today()).toBe('2026-09-18');
    expect(prepare.mock.calls).toEqual([['2026-09-17'], ['2026-09-18']]);
  });

  it('가려진 화면은 자정이 지나도 두고, 다시 보일 때 옮긴다', async () => {
    const { today, prepare } = await openOn('2026-09-16');
    await show('hidden');
    await step(8 * 60 * 60_000);
    expect(prepare).not.toHaveBeenCalled();
    await show('visible');
    expect(today()).toBe('2026-09-17');
  });

  it('보이는 채로 기기가 잠들었다 깨면 1분 안에 옮긴다', async () => {
    const { today } = await openOn('2026-09-16');
    vi.setSystemTime(at(17, 8));
    await step(60_000);
    expect(today()).toBe('2026-09-17');
  });

  it('같은 날에 다시 보이면 아무것도 하지 않는다', async () => {
    const { today, prepare } = await openOn('2026-09-16');
    await show('hidden');
    await show('visible');
    expect(prepare).not.toHaveBeenCalled();
    expect(today()).toBe('2026-09-16');
    expect(vi.getTimerCount()).toBe(1);
  });

  it('연 날이 이미 오늘이 아니면 바로 옮긴다. 날짜가 뒤로 가도(시간대를 옮김) 같다', async () => {
    const { today } = await openOn('2026-09-17');
    expect(today()).toBe('2026-09-16');
  });

  it('받는 중에는 겹쳐 받지 않고, 받지 못하면 보던 날을 둔 채 간격을 늘려 다시 받는다', async () => {
    const first = Promise.withResolvers<void>();
    const prepare = vi.fn(async (_day: string) => {});
    prepare.mockReturnValueOnce(first.promise).mockRejectedValueOnce(new Error('offline'));
    const { today } = await openOn('2026-09-15', prepare);
    await show('visible');
    expect(prepare).toHaveBeenCalledTimes(1);

    first.reject(new Error('offline'));
    await step(1_499);
    expect(prepare).toHaveBeenCalledTimes(1);
    await step(1);
    expect(prepare).toHaveBeenCalledTimes(2);
    await step(2_999);
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(today()).toBe('2026-09-15');
    await step(1);
    expect(prepare).toHaveBeenCalledTimes(3);
    expect(today()).toBe('2026-09-16');
  });

  it('다시 받기를 기다리는 사이 다시 보이면 바로 받는다', async () => {
    const prepare = vi.fn(async (_day: string) => {});
    prepare.mockRejectedValueOnce(new Error('offline'));
    const { today } = await openOn('2026-09-15', prepare);
    await show('hidden');
    await show('visible');
    expect(today()).toBe('2026-09-16');
    await step(1_500);
    expect(prepare).toHaveBeenCalledTimes(2);
  });

  it('화면을 떠나면 보지 않는다', async () => {
    const { prepare, unmount } = await openOn('2026-09-16');
    unmount();
    await step(24 * 60 * 60_000);
    await show('visible');
    expect(prepare).not.toHaveBeenCalled();
  });

  it('받는 중에 떠나면 받지 못해도 다시 받지 않는다', async () => {
    const receiving = Promise.withResolvers<void>();
    const prepare = vi.fn(() => receiving.promise);
    const { unmount } = await openOn('2026-09-15', prepare);
    unmount();
    receiving.reject(new Error('offline'));
    await step(60_000);
    expect(prepare).toHaveBeenCalledTimes(1);
  });
});
