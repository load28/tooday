// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TRPCClientError } from '@trpc/client';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { accountErrorMessage } from '@/features/auth/account-errors';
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

/** BFF의 SERVER_BUSY(argon2 대기열 초과) → tRPC SERVICE_UNAVAILABLE(503) + data.appCode */
function serverBusy() {
  return TRPCClientError.from({
    error: {
      code: -32_603,
      message: '요청이 몰려 있습니다.',
      data: { code: 'SERVICE_UNAVAILABLE', httpStatus: 503, appCode: 'SERVER_BUSY' },
    },
  } as never);
}

function renderWithI18n(node: ReactNode) {
  return render(<I18nProvider value={{ locale: 'ko', dictionary: t }}>{node}</I18nProvider>);
}

function fill(container: HTMLElement, name: string, value: string) {
  fireEvent.change(container.querySelector(`input[name="${name}"]`) as HTMLInputElement, { target: { value } });
}

afterEach(() => {
  cleanup();
  mocks.mutateAsync.mockReset();
});

describe('서버 혼잡(503) 처리 (T052 C)', () => {
  it('로그인이 SERVICE_UNAVAILABLE을 받으면 혼잡 문구를 보여 준다', async () => {
    mocks.mutateAsync.mockRejectedValue(serverBusy());
    const { container } = renderWithI18n(<LoginScreen />);
    fill(container, 'email', 'a@b.co');
    fill(container, 'password', 'password123');
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(screen.getByText(t.auth.serverBusy)).toBeTruthy());
  });

  it('가입이 SERVICE_UNAVAILABLE을 받으면 혼잡 문구를 보여 준다', async () => {
    mocks.mutateAsync.mockRejectedValue(serverBusy());
    const { container } = renderWithI18n(<SignupScreen />);
    fill(container, 'name', '이름');
    fill(container, 'email', 'a@b.co');
    fill(container, 'password', 'password123');
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(screen.getByText(t.auth.serverBusy)).toBeTruthy());
  });

  it('비밀번호 변경·계정 삭제의 SERVICE_UNAVAILABLE은 혼잡 문구', () => {
    expect(accountErrorMessage(serverBusy(), t)).toBe(t.settings.security.error.serverBusy);
  });
});

describe('가입 흔한 비밀번호 (T052 v1.2 appCode)', () => {
  it('PASSWORD_TOO_COMMON이면 비밀번호 필드에 흔한 비밀번호 문구를 보여 준다', async () => {
    mocks.mutateAsync.mockRejectedValue(
      TRPCClientError.from({
        error: {
          code: -32_022,
          message: '너무 흔하거나 추측하기 쉬운 비밀번호입니다.',
          data: { code: 'UNPROCESSABLE_CONTENT', httpStatus: 422, appCode: 'PASSWORD_TOO_COMMON' },
        },
      } as never),
    );
    const { container } = renderWithI18n(<SignupScreen />);
    fill(container, 'name', '이름');
    fill(container, 'email', 'a@b.co');
    fill(container, 'password', 'password123');
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(screen.getByText(t.auth.passwordTooCommon)).toBeTruthy());
  });
});
