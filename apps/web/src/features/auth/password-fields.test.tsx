// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthServerCacheProvider } from '@/entities/auth/context';
import { type AuthTransport, createAuthServerCache } from '@/entities/auth/server-cache';
import { ChangePasswordSheet } from '@/features/auth/change-password-sheet';
import { DeleteAccountSheet } from '@/features/auth/delete-account-sheet';
import { LoginScreen } from '@/features/auth/login-screen';
import { SecuritySection } from '@/features/auth/settings-security-section';
import { SettingsStoreProvider } from '@/features/auth/settings-store';
import { SignupScreen } from '@/features/auth/signup-screen';
import { getDictionary, I18nProvider } from '@/shared/i18n';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));

const t = getDictionary('ko');
const copy = t.settings.security;

function renderWithAuth(node: ReactNode) {
  const transport: AuthTransport = {
    getCurrentUser: vi.fn(async () => ({ user: { id: 'u1', email: 'one@example.com', name: '하나' } })),
    login: vi.fn(),
    signup: vi.fn(),
    logout: vi.fn(),
    changePassword: vi.fn(),
    logoutAll: vi.fn(),
    deleteAccount: vi.fn(),
    clearUserData: vi.fn(),
    accountChanged: vi.fn(),
    signedOut: vi.fn(),
  };
  return render(
    <I18nProvider value={{ locale: 'ko', dictionary: t }}>
      <AuthServerCacheProvider cache={createAuthServerCache(transport)}>
        <SettingsStoreProvider>{node}</SettingsStoreProvider>
      </AuthServerCacheProvider>
    </I18nProvider>,
  );
}

const describeInput = (element: HTMLInputElement) => ({
  type: element.type,
  name: element.name,
  autoComplete: element.getAttribute('autocomplete'),
  maxLength: element.maxLength,
});

const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));

afterEach(cleanup);

describe('비밀번호 칸은 넘는 입력을 자르지 않는다 (T407)', () => {
  it('다섯 칸 모두 길이 상한을 걸지 않고, 이름과 자동 완성 이름은 비밀번호의 종류와 맞는다', async () => {
    const shown: Record<string, ReturnType<typeof describeInput>> = {};
    const passwordInput = () => document.querySelector<HTMLInputElement>('input[type="password"]') as HTMLInputElement;

    renderWithAuth(<LoginScreen />);
    shown.login = describeInput(passwordInput());
    cleanup();

    renderWithAuth(<SignupScreen />);
    shown.signup = describeInput(passwordInput());
    cleanup();

    renderWithAuth(
      <>
        <SecuritySection openAccountScreen={async () => 'not-in-app'} onNotice={vi.fn()} />
        <ChangePasswordSheet onDone={vi.fn()} />
        <DeleteAccountSheet />
      </>,
    );
    await click(copy.changePassword.action);
    shown.changeCurrent = describeInput(await screen.findByLabelText<HTMLInputElement>(copy.currentPassword));
    shown.changeNew = describeInput(screen.getByLabelText<HTMLInputElement>(copy.newPassword));
    await click(t.settings.cancel);
    await waitFor(() => expect(screen.queryByLabelText(copy.newPassword)).toBeNull());
    await click(copy.deleteAccount.action);
    await click(copy.deleteAccount.continue);
    shown.deleteCurrent = describeInput(await screen.findByLabelText<HTMLInputElement>(copy.currentPassword));

    const password = (name: string, autoComplete: string) => ({ type: 'password', name, autoComplete, maxLength: -1 });
    expect(shown).toEqual({
      login: password('password', 'current-password'),
      signup: password('password', 'new-password'),
      changeCurrent: password('current-password', 'current-password'),
      changeNew: password('new-password', 'new-password'),
      deleteCurrent: password('password', 'current-password'),
    });
  });
});
