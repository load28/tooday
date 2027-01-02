import type { AppTab } from '@tooday/shared';

export const TAB_PATH = {
  today: '/today',
  projects: '/projects',
  insights: '/insights',
} as const satisfies Record<AppTab, string>;

export const TABS = Object.keys(TAB_PATH) as AppTab[];

export function activeTab(pathname: string): AppTab {
  return TABS.find((tab) => pathname.startsWith(TAB_PATH[tab])) ?? 'today';
}

export function tabDestination(pathname: string, tab: AppTab): (typeof TAB_PATH)[AppTab] | null {
  return pathname === TAB_PATH[tab] ? null : TAB_PATH[tab];
}
