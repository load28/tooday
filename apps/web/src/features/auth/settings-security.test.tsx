// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { User } from '@tooday/shared';
import { TRPCClientError } from '@trpc/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthServerCacheProvider } from '@/entities/auth/context';
import { type AuthTransport, createAuthServerCache } from '@/entities/auth/server-cache';
import { accountErrorMessage } from '@/features/auth/account-errors';
import {
  ChangePasswordSheet,
  DeleteAccountSheet,
  LogoutAllConfirmationSheet,
  SecuritySection,
} from '@/features/auth/settings-security';
import { SettingsStoreProvider } from '@/features/auth/settings-store';
import { getDictionary, I18nProvider } from '@/shared/i18n';

const t = getDictionary('ko');
const user: User = { id: 'u1', email: 'one@example.com', name: '하나' };

function trpcError(code: string, appCode?: string) {
  return TRPCClientError.from({ error: { message: 'x', code: -32_000, data: { code, appCode } } });
}

function renderSecurity(overrides: Partial<AuthTransport> = {}) {
  const transport: AuthTransport = {
    getCurrentUser: vi.fn(async () => ({ user })),
    login: vi.fn(async () => user),
    signup: vi.fn(async () => user),
    logout: vi.fn(async () => {}),
    changePassword: vi.fn(async () => {}),
    logoutAll: vi.fn(async () => {}),
    deleteAccount: vi.fn(async () => {}),
    clearUserData: vi.fn(async () => {}),
    ...overrides,
  };
  const cache = createAuthServerCache(transport);
  const navigateToLogin = vi.fn(async () => {});
  const onDone = vi.fn();
  render(
    <I18nProvider value={{ locale: 'ko', dictionary: t }}>
      <AuthServerCacheProvider cache={cache}>
        <SettingsStoreProvider>
          <SecuritySection />
          <ChangePasswordSheet onDone={onDone} />
          <LogoutAllConfirmationSheet navigateToLogin={navigateToLogin} />
          <DeleteAccountSheet navigateToLogin={navigateToLogin} />
        </SettingsStoreProvider>
      </AuthServerCacheProvider>
    </I18nProvider>,
  );
  return { transport, navigateToLogin, onDone, cache };
}

// Ark Dialog는 열림이 비동기라 find*로 기다린다
const type = async (label: string, value: string) => fireEvent.change(await screen.findByLabelText(label), { target: { value } });
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));

afterEach(cleanup);

describe('accountErrorMessage', () => {
  it('FORBIDDEN → 비밀번호 오류, TOO_MANY_REQUESTS → 시도 과다, UNPROCESSABLE_CONTENT → 동일한 비밀번호, 그 외 → 일반 문구', () => {
    expect(accountErrorMessage(trpcError('FORBIDDEN'), t)).toBe(t.settings.security.error.invalidPassword);
    expect(accountErrorMessage(trpcError('TOO_MANY_REQUESTS'), t)).toBe(t.settings.security.error.rateLimited);
    expect(accountErrorMessage(trpcError('UNPROCESSABLE_CONTENT'), t)).toBe(t.settings.security.error.passwordUnchanged);
    expect(accountErrorMessage(new Error('offline'), t)).toBe(t.settings.security.error.unexpected);
  });

  it('같은 422도 appCode로 PASSWORD_TOO_COMMON과 PASSWORD_UNCHANGED를 구분한다 (T052 v1.2)', () => {
    expect(accountErrorMessage(trpcError('UNPROCESSABLE_CONTENT', 'PASSWORD_TOO_COMMON'), t)).toBe(
      t.settings.security.error.passwordTooCommon,
    );
    expect(accountErrorMessage(trpcError('UNPROCESSABLE_CONTENT', 'PASSWORD_UNCHANGED'), t)).toBe(
      t.settings.security.error.passwordUnchanged,
    );
    expect(t.settings.security.error.passwordTooCommon).not.toBe(t.settings.security.error.passwordUnchanged);
  });
});

describe('설정 > 보안 (T051 D)', () => {
  it('비밀번호 변경: 짧은 새 비밀번호는 클라이언트에서 막고, 유효하면 전송 후 안내한다', async () => {
    const { transport, onDone } = renderSecurity();
    await click(t.settings.security.changePassword.action);
    await type(t.settings.security.currentPassword, 'old-password');
    await type(t.settings.security.newPassword, 'short');
    await click(t.settings.security.changePassword.submit);
    expect(await screen.findByText(t.settings.security.changePassword.newTooShort({ min: 8 }))).toBeTruthy();
    expect(transport.changePassword).not.toHaveBeenCalled();

    await type(t.settings.security.newPassword, 'new-password');
    await click(t.settings.security.changePassword.submit);
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(t.settings.security.changePassword.done));
    expect(transport.changePassword).toHaveBeenCalledWith(
      { currentPassword: 'old-password', newPassword: 'new-password' },
      expect.any(AbortSignal),
    );
  });

  it('비밀번호 변경: 서버 403이면 비밀번호 오류 문구를 보여준다', async () => {
    renderSecurity({
      changePassword: async () => {
        throw trpcError('FORBIDDEN');
      },
    });
    await click(t.settings.security.changePassword.action);
    await type(t.settings.security.currentPassword, 'wrong-password');
    await type(t.settings.security.newPassword, 'new-password');
    await click(t.settings.security.changePassword.submit);
    expect((await screen.findByRole('alert')).textContent).toBe(t.settings.security.error.invalidPassword);
  });

  it('모든 기기 로그아웃: 확인 후 전송하고 로그인 화면으로 보낸다', async () => {
    const { transport, navigateToLogin } = renderSecurity();
    await click(t.settings.security.logoutAll.action);
    await click(t.settings.security.logoutAll.confirm);
    await waitFor(() => expect(navigateToLogin).toHaveBeenCalled());
    expect(transport.logoutAll).toHaveBeenCalledTimes(1);
  });

  it('계정 삭제: 경고 → 비밀번호 확인 2단계를 거쳐야 전송되고, 429면 시도 과다 문구', async () => {
    const deleteAccount = vi.fn(async () => {
      throw trpcError('TOO_MANY_REQUESTS');
    });
    const { navigateToLogin } = renderSecurity({ deleteAccount });
    await click(t.settings.security.deleteAccount.action);
    expect(screen.queryByLabelText(t.settings.security.currentPassword)).toBeNull();
    await click(t.settings.security.deleteAccount.continue);

    await click(t.settings.security.deleteAccount.confirm);
    expect(await screen.findByText(t.settings.security.deleteAccount.passwordRequired)).toBeTruthy();
    expect(deleteAccount).not.toHaveBeenCalled();

    await type(t.settings.security.currentPassword, 'password');
    await click(t.settings.security.deleteAccount.confirm);
    expect((await screen.findByRole('alert')).textContent).toBe(t.settings.security.error.rateLimited);
    expect(deleteAccount).toHaveBeenCalledTimes(1);
    expect(navigateToLogin).not.toHaveBeenCalled();
  });

  it('계정 삭제 성공 시 로그인 화면으로 보낸다', async () => {
    const { transport, navigateToLogin } = renderSecurity();
    await click(t.settings.security.deleteAccount.action);
    await click(t.settings.security.deleteAccount.continue);
    await type(t.settings.security.currentPassword, 'password');
    await click(t.settings.security.deleteAccount.confirm);
    await waitFor(() => expect(navigateToLogin).toHaveBeenCalled());
    expect(transport.deleteAccount).toHaveBeenCalledWith({ password: 'password' }, expect.any(AbortSignal));
  });
});
