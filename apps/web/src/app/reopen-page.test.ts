import { afterEach, expect, it, vi } from 'vitest';
import { reopenPage } from '@/app/reopen-page';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('앞 계정의 주소를 기록에 남기지 않고 첫 화면을 새로 연다 (T297)', () => {
  const location = { replace: vi.fn(), assign: vi.fn(), reload: vi.fn() };
  vi.stubGlobal('window', { location });
  reopenPage();
  expect(location.replace.mock.calls).toEqual([['/']]);
  expect(location.assign).not.toHaveBeenCalled();
  expect(location.reload).not.toHaveBeenCalled();
});
