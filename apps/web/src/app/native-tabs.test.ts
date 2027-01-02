// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import type { AppTab } from '@tooday/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNativeBridge } from '@/app/native-bridge/protocol';
import { fakeTransport } from '@/app/native-bridge/transport.fixture';
import {
  browserDrawsNativeTabs,
  connectNativeTabs,
  DEFAULT_NATIVE_TAB_BAR_HEIGHT,
  resetNativeTabBarHeight,
  useNativeTabBarHeight,
} from '@/app/native-tabs';

afterEach(() => {
  resetNativeTabBarHeight();
  vi.unstubAllGlobals();
});

function connected() {
  const fake = fakeTransport();
  const opened: AppTab[] = [];
  const disconnect = connectNativeTabs(createNativeBridge(fake.transport), (tab) => opened.push(tab));
  return { ...fake, opened, disconnect };
}

describe('앱 탭바 (T475)', () => {
  it('앱이 누른 탭을 연다', () => {
    const { answer, opened } = connected();

    answer({ jsonrpc: '2.0', method: 'tab.selected', params: { tab: 'insights' } });

    expect(opened).toEqual(['insights']);
  });

  it('앱이 알려 준 탭바 높이를 쓰고, 알려 주기 전에는 기본 높이다', () => {
    const { answer } = connected();
    const { result } = renderHook(() => useNativeTabBarHeight());
    expect(result.current).toBe(DEFAULT_NATIVE_TAB_BAR_HEIGHT);

    act(() => answer({ jsonrpc: '2.0', method: 'layout.changed', params: { tabBarHeight: 83 } }));
    expect(result.current).toBe(83);

    act(() => answer({ jsonrpc: '2.0', method: 'layout.changed', params: { tabBarHeight: 0 } }));
    expect(result.current).toBe(0);
  });

  it('연결 답의 첫 높이를 먼저 쓴다', () => {
    connectNativeTabs(createNativeBridge(fakeTransport().transport), () => {}, 83);
    const { result } = renderHook(() => useNativeTabBarHeight());

    expect(result.current).toBe(83);
  });

  it('받지 않을 높이는 버린다', () => {
    const { answer } = connected();
    const { result } = renderHook(() => useNativeTabBarHeight());

    act(() => answer({ jsonrpc: '2.0', method: 'layout.changed', params: { tabBarHeight: -1 } }));

    expect(result.current).toBe(DEFAULT_NATIVE_TAB_BAR_HEIGHT);
  });

  it('끊은 뒤에는 탭도 높이도 받지 않는다', () => {
    const { answer, opened, disconnect } = connected();
    const { result } = renderHook(() => useNativeTabBarHeight());

    disconnect();
    act(() => {
      answer({ jsonrpc: '2.0', method: 'tab.selected', params: { tab: 'today' } });
      answer({ jsonrpc: '2.0', method: 'layout.changed', params: { tabBarHeight: 83 } });
    });

    expect(opened).toEqual([]);
    expect(result.current).toBe(DEFAULT_NATIVE_TAB_BAR_HEIGHT);
  });
});

describe('브라우저에서 읽는 탭바 표시 (T475)', () => {
  it.each([
    ['지금 버전의 표시', 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 TooDayTabs/1', true],
    ['표시 없음', 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15', false],
    ['다른 버전', 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 TooDayTabs/2', false],
  ])('%s면 %s', (_, userAgent, expected) => {
    vi.stubGlobal('navigator', { userAgent });
    expect(browserDrawsNativeTabs()).toBe(expected);
  });
});
