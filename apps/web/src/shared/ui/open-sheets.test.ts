import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeTopSheet, isAnySheetOpen, registerOpenSheet, subscribeOpenSheets } from '@/shared/ui/open-sheets';

const stops: (() => void)[] = [];

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

function open(close = vi.fn()) {
  stops.push(registerOpenSheet(close));
  return close;
}

describe('열린 시트 (T476)', () => {
  it('열린 시트가 없으면 닫을 것이 없다', () => {
    expect(isAnySheetOpen()).toBe(false);
    expect(closeTopSheet()).toBe(false);
  });

  it('가장 나중에 연 시트부터 닫게 한다', () => {
    const first = open();
    const second = open();

    expect(isAnySheetOpen()).toBe(true);
    expect(closeTopSheet()).toBe(true);
    expect(second).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
  });

  it('닫힌 시트는 빠지고, 두 번 빼도 다른 시트를 건드리지 않는다', () => {
    const first = open();
    const unregister = registerOpenSheet(vi.fn());

    unregister();
    unregister();
    closeTopSheet();

    expect(first).toHaveBeenCalledOnce();
  });

  it('열고 닫을 때마다 알리고, 그만 들으면 알리지 않는다', () => {
    const heard = vi.fn();
    const stop = subscribeOpenSheets(heard);

    const unregister = registerOpenSheet(vi.fn());
    unregister();
    stop();
    open();

    expect(heard).toHaveBeenCalledTimes(2);
  });
});
