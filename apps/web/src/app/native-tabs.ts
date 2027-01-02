import { type AppTab, drawsNativeTabs } from '@tooday/shared';
import { useSyncExternalStore } from 'react';
import type { NativeBridge } from '@/app/native-bridge/protocol';

export const DEFAULT_NATIVE_TAB_BAR_HEIGHT = 56;

let tabBarHeight = DEFAULT_NATIVE_TAB_BAR_HEIGHT;
const listeners = new Set<() => void>();

function setTabBarHeight(next: number) {
  if (next === tabBarHeight) return;
  tabBarHeight = next;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function browserDrawsNativeTabs(): boolean {
  return drawsNativeTabs(navigator.userAgent);
}

export async function requestDrawsNativeTabs(): Promise<boolean> {
  const { getRequestHeader } = await import('@tanstack/react-start/server');
  return drawsNativeTabs(getRequestHeader('User-Agent') ?? '');
}

export function currentNativeTabBarHeight(): number {
  return tabBarHeight;
}

export function useNativeTabBarHeight(): number {
  return useSyncExternalStore(subscribe, currentNativeTabBarHeight, () => DEFAULT_NATIVE_TAB_BAR_HEIGHT);
}

export function resetNativeTabBarHeight() {
  setTabBarHeight(DEFAULT_NATIVE_TAB_BAR_HEIGHT);
}

export function connectNativeTabs(
  bridge: Pick<NativeBridge, 'on'>,
  openTab: (tab: AppTab) => void,
  initialTabBarHeight?: number,
): () => void {
  if (initialTabBarHeight !== undefined) setTabBarHeight(initialTabBarHeight);
  const stops = [
    bridge.on('tab.selected', ({ tab }) => openTab(tab)),
    bridge.on('layout.changed', ({ tabBarHeight: next }) => setTabBarHeight(next)),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
