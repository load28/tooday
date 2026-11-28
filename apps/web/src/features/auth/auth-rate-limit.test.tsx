// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TRPCClientError } from '@trpc/client';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LoginScreen } from '@/features/auth/login-screen';
import { SignupScreen } from '@/features/auth/signup-screen';
import { getDictionary, I18nProvider } from '@/shared/i18n';

const mocks = vi.hoisted(() => ({ mutateAsync: vi.fn(), navigate: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));
vi.mock('@/entities/auth/context', () => ({
  useAuthAction: () => ({ mutateAsync: mocks.mutateAsync }),
}));

const t = getDictionary('ko');

function tooManyRequests() {
  return TRPCClientError.from({
    error: { code: -32029, message: '요청이 너무 많습니다.', data: { code: 'TOO_MANY_REQUESTS', httpStatus: 429 } },
  } as never);
}

function renderWithI18n(node: ReactNode) {
  return render(<I18nProvider value={{ locale: 'ko', dictionary: t }}>{node}</I18nProvider>);
}

afterEach(() => {
  cleanup();
  mocks.mutateAsync.mockReset();
});

describe('로그인·가입 폼의 429 처리 (T051-A)', () => {
  it('로그인이 TOO_MANY_REQUESTS를 받으면 한도 문구를 보여 준다', async () => {
    mocks.mutateAsync.mockRejectedValue(tooManyRequests());
    const { container } = renderWithI18n(<LoginScreen />);
    fireEvent.change(container.querySelector('input[name="email"]') as HTMLInputElement, { target: { value: 'a@b.co' } });
    fireEvent.change(container.querySelector('input[name="password"]') as HTMLInputElement, {
      target: { value: 'password123' },
    });
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(screen.getByText(t.auth.rateLimited)).toBeTruthy());
    expect(t.auth.rateLimited).toBe('시도가 너무 많아요. 잠시 후 다시 시도해 주세요.');
  });

  it('가입이 TOO_MANY_REQUESTS를 받으면 한도 문구를 보여 준다', async () => {
    mocks.mutateAsync.mockRejectedValue(tooManyRequests());
    const { container } = renderWithI18n(<SignupScreen />);
    fireEvent.change(container.querySelector('input[name="name"]') as HTMLInputElement, { target: { value: '이름' } });
    fireEvent.change(container.querySelector('input[name="email"]') as HTMLInputElement, { target: { value: 'a@b.co' } });
    fireEvent.change(container.querySelector('input[name="password"]') as HTMLInputElement, {
      target: { value: 'password123' },
    });
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(screen.getByText(t.auth.rateLimited)).toBeTruthy());
  });

  it('로그인 비밀번호 129자는 가입 상한을 넘어도 요청을 보내고, 1025자는 상한 문구를 보여 요청하지 않는다', async () => {
    mocks.mutateAsync.mockRejectedValue(new Error('network'));
    const { container } = renderWithI18n(<LoginScreen />);
    const email = container.querySelector('input[name="email"]') as HTMLInputElement;
    const password = container.querySelector('input[name="password"]') as HTMLInputElement;
    const form = container.querySelector('form') as HTMLFormElement;
    fireEvent.change(email, { target: { value: 'a@b.co' } });
    fireEvent.change(password, { target: { value: 'a'.repeat(129) } });
    fireEvent.submit(form);
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledTimes(1));

    mocks.mutateAsync.mockClear();
    fireEvent.change(password, { target: { value: 'a'.repeat(1025) } });
    fireEvent.submit(form);
    await waitFor(() => expect(screen.getByText(t.auth.password.tooLong({ max: 1024 }))).toBeTruthy());
    expect(mocks.mutateAsync).not.toHaveBeenCalled();
  });
});
