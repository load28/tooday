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

/** tRPC 에러 응답. appCode를 빼면 appCode 없는 옛 응답(tRPC 코드 폴백)이다. */
function trpcError(code: string, httpStatus: number, appCode?: string) {
  return TRPCClientError.from({
    error: { code: -32_000, message: code, data: { code, httpStatus, ...(appCode ? { appCode } : {}) } },
  } as never);
}

function renderWithI18n(node: ReactNode) {
  return render(<I18nProvider value={{ locale: 'ko', dictionary: t }}>{node}</I18nProvider>);
}

function fill(container: HTMLElement, name: string, value: string) {
  fireEvent.change(container.querySelector(`input[name="${name}"]`) as HTMLInputElement, { target: { value } });
}

function submitLogin(error: unknown) {
  mocks.mutateAsync.mockRejectedValue(error);
  const { container } = renderWithI18n(<LoginScreen />);
  fill(container, 'email', 'a@b.co');
  fill(container, 'password', 'password123');
  fireEvent.submit(container.querySelector('form') as HTMLFormElement);
  return container;
}

function submitSignup(error: unknown) {
  mocks.mutateAsync.mockRejectedValue(error);
  const { container } = renderWithI18n(<SignupScreen />);
  fill(container, 'name', '이름');
  fill(container, 'email', 'a@b.co');
  fill(container, 'password', 'password123');
  fireEvent.submit(container.querySelector('form') as HTMLFormElement);
  return container;
}

afterEach(() => {
  cleanup();
  mocks.mutateAsync.mockReset();
});

/** 로그인·가입이 공통으로 폼 레벨 문구로 바꾸는 서버 에러 (T073 고정 테스트) */
const sharedFormErrors = [
  ['RATE_LIMITED appCode', () => trpcError('TOO_MANY_REQUESTS', 429, 'RATE_LIMITED'), t.auth.rateLimited],
  ['TOO_MANY_REQUESTS 폴백', () => trpcError('TOO_MANY_REQUESTS', 429), t.auth.rateLimited],
  ['SERVER_BUSY appCode', () => trpcError('SERVICE_UNAVAILABLE', 503, 'SERVER_BUSY'), t.auth.serverBusy],
  ['SERVICE_UNAVAILABLE 폴백', () => trpcError('SERVICE_UNAVAILABLE', 503), t.auth.serverBusy],
  ['tRPC가 아닌 에러', () => new Error('network'), t.common.error.unexpected],
  ['모르는 tRPC 에러', () => trpcError('INTERNAL_SERVER_ERROR', 500), t.common.error.unexpected],
] as const;

describe('로그인 서버 에러 → 폼 에러 매핑 (T073)', () => {
  it.each([
    ['INVALID_CREDENTIALS appCode', () => trpcError('UNAUTHORIZED', 401, 'INVALID_CREDENTIALS')],
    ['UNAUTHORIZED 폴백', () => trpcError('UNAUTHORIZED', 401)],
  ])('%s면 비밀번호 필드에 자격 증명 오류 문구를 보여 준다', async (_label, makeError) => {
    const container = submitLogin(makeError());
    await waitFor(() => expect(screen.getByText(t.auth.login.invalidCredentials)).toBeTruthy());
    expect(container.querySelector('input[name="password"]')?.getAttribute('aria-invalid')).toBe('true');
  });

  it.each(sharedFormErrors)('%s면 폼 문구를 보여 준다', async (_label, makeError, message) => {
    submitLogin(makeError());
    await waitFor(() => expect(screen.getByText(message)).toBeTruthy());
  });

  it('가입 전용 코드(EMAIL_TAKEN)는 로그인에서 알 수 없는 오류로 본다', async () => {
    submitLogin(trpcError('CONFLICT', 409, 'EMAIL_TAKEN'));
    await waitFor(() => expect(screen.getByText(t.common.error.unexpected)).toBeTruthy());
  });
});

describe('가입 서버 에러 → 폼 에러 매핑 (T073)', () => {
  it.each([
    ['EMAIL_TAKEN appCode', () => trpcError('CONFLICT', 409, 'EMAIL_TAKEN')],
    ['CONFLICT 폴백', () => trpcError('CONFLICT', 409)],
  ])('%s면 이메일 필드에 중복 문구를 보여 준다', async (_label, makeError) => {
    const container = submitSignup(makeError());
    await waitFor(() => expect(screen.getByText(t.auth.signup.emailTaken)).toBeTruthy());
    expect(container.querySelector('input[name="email"]')?.getAttribute('aria-invalid')).toBe('true');
  });

  it('PASSWORD_TOO_COMMON이면 비밀번호 필드에 흔한 비밀번호 문구를 보여 준다', async () => {
    const container = submitSignup(trpcError('UNPROCESSABLE_CONTENT', 422, 'PASSWORD_TOO_COMMON'));
    await waitFor(() => expect(screen.getByText(t.auth.passwordTooCommon)).toBeTruthy());
    expect(container.querySelector('input[name="password"]')?.getAttribute('aria-invalid')).toBe('true');
  });

  it('appCode 없는 UNPROCESSABLE_CONTENT는 흔한 비밀번호로 보지 않고 알 수 없는 오류로 본다', async () => {
    submitSignup(trpcError('UNPROCESSABLE_CONTENT', 422));
    await waitFor(() => expect(screen.getByText(t.common.error.unexpected)).toBeTruthy());
  });

  it.each(sharedFormErrors)('%s면 폼 문구를 보여 준다', async (_label, makeError, message) => {
    submitSignup(makeError());
    await waitFor(() => expect(screen.getByText(message)).toBeTruthy());
  });

  it('로그인 전용 코드(INVALID_CREDENTIALS)는 가입에서 알 수 없는 오류로 본다', async () => {
    submitSignup(trpcError('UNAUTHORIZED', 401, 'INVALID_CREDENTIALS'));
    await waitFor(() => expect(screen.getByText(t.common.error.unexpected)).toBeTruthy());
  });
});
