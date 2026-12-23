// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { SignupScreen } from '@/features/auth/signup-screen';
import { getDictionary, I18nProvider } from '@/shared/i18n';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));
vi.mock('@/entities/auth/context', () => ({ useAuthAction: () => ({ mutateAsync: vi.fn() }) }));

afterEach(cleanup);

it('비밀번호 입력의 안내는 규칙의 하한을 보인다', () => {
  const { container } = render(
    <I18nProvider value={{ locale: 'ko', dictionary: getDictionary('ko') }}>
      <SignupScreen />
    </I18nProvider>,
  );
  expect(container.querySelector<HTMLInputElement>('input[name="password"]')?.placeholder).toBe('8자 이상');
});
