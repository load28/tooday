// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { SignupScreen } from '@/features/auth/signup-screen';
import { getDictionary, I18nProvider } from '@/shared/i18n';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));
vi.mock('@/entities/auth/context', () => ({ useAuthAction: () => ({ mutateAsync: vi.fn() }) }));

const t = getDictionary('ko');

function open() {
  const { container } = render(
    <I18nProvider value={{ locale: 'ko', dictionary: t }}>
      <SignupScreen />
    </I18nProvider>,
  );
  return (name: string) => container.querySelector<HTMLInputElement>(`input[name="${name}"]`) as HTMLInputElement;
}

afterEach(cleanup);

it('비밀번호 입력의 안내는 규칙의 하한을 보인다', () => {
  const input = open();
  expect(input('password').placeholder).toBe('8자 이상');
});

it('이메일을 틀리게 적어 제출한 뒤 이름을 지우면, 이름 칸에 이름이 필요하다고 보인다 (T375)', async () => {
  const input = open();
  fireEvent.change(input('name'), { target: { value: '하나' } });
  fireEvent.change(input('email'), { target: { value: 'hana' } });
  fireEvent.change(input('password'), { target: { value: 'password123' } });
  fireEvent.click(screen.getByRole('button', { name: t.auth.signup.submit }));
  expect(await screen.findByText(t.auth.signup.emailInvalid)).toBeTruthy();
  expect(input('name').getAttribute('aria-invalid')).toBeNull();

  fireEvent.change(input('name'), { target: { value: '' } });
  const required = await screen.findByText(t.auth.signup.nameRequired);
  await waitFor(() => expect(input('name').getAttribute('aria-describedby')).toBe(required.id));
});
