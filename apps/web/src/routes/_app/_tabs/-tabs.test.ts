import { APP_TABS } from '@tooday/shared';
import { describe, expect, it } from 'vitest';
import { activeTab, TAB_PATH, tabDestination } from '@/routes/_app/_tabs/-tabs';

describe('탭 (T475)', () => {
  it('공유 계약의 탭마다 경로가 있다', () => {
    expect(Object.keys(TAB_PATH)).toEqual([...APP_TABS]);
  });

  it.each([
    ['/today', 'today'],
    ['/projects', 'projects'],
    ['/projects/7c9e6679-7425-40de-944b-e07fc1f90ae7', 'projects'],
    ['/insights', 'insights'],
    ['/settings', 'today'],
  ] as const)('%s의 켜진 탭은 %s다', (pathname, tab) => {
    expect(activeTab(pathname)).toBe(tab);
  });

  it('이미 그 탭의 첫 화면이면 가지 않고, 상세에서 같은 탭을 누르면 목록으로 간다', () => {
    expect(tabDestination('/projects', 'projects')).toBeNull();
    expect(tabDestination('/projects/7c9e6679-7425-40de-944b-e07fc1f90ae7', 'projects')).toBe('/projects');
    expect(tabDestination('/today', 'insights')).toBe('/insights');
  });
});
