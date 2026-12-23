import { afterEach, expect, it, vi } from 'vitest';
import { reopenPage } from '@/app/reopen-page';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('새 문서가 늦게 와 거절이 이어져도 여는 중인 화면을 다시 열지 않는다 (T297)', () => {
  const reload = vi.fn();
  vi.stubGlobal('window', { location: { reload } });
  reopenPage();
  reopenPage();
  expect(reload).toHaveBeenCalledTimes(1);
});
