// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { User } from '@tooday/shared';
import { TRPCClientError } from '@trpc/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthServerCacheProvider } from '@/entities/auth/context';
import { type AuthTransport, createAuthServerCache } from '@/entities/auth/server-cache';
import { accountErrorMessage } from '@/features/auth/account-errors';
import { ChangePasswordSheet } from '@/features/auth/change-password-sheet';
import { DeleteAccountSheet } from '@/features/auth/delete-account-sheet';
import { LogoutAllConfirmationSheet } from '@/features/auth/logout-sheets';
import { type AccountOpen, type OpenAccountScreen, SecuritySection } from '@/features/auth/settings-security-section';
import { SettingsStoreProvider } from '@/features/auth/settings-store';
import { getDictionary, I18nProvider } from '@/shared/i18n';

const t = getDictionary('ko');
const user: User = { id: 'u1', email: 'one@example.com', name: '하나' };

function trpcError(code: string, appCode?: string) {
  return TRPCClientError.from({ error: { message: 'x', code: -32_000, data: { code, appCode } } });
}

function renderSecurity(overrides: Partial<AuthTransport> = {}, openAccountScreen: OpenAccountScreen = async () => 'not-in-app') {
  const transport: AuthTransport = {
    getCurrentUser: vi.fn(async () => ({ user })),
    login: vi.fn(async () => user),
    signup: vi.fn(async () => user),
    logout: vi.fn(async () => {}),
    changePassword: vi.fn(async () => {}),
    logoutAll: vi.fn(async () => {}),
    deleteAccount: vi.fn(async () => {}),
    clearUserData: vi.fn(async () => {}),
    accountChanged: vi.fn(),
    signedOut: vi.fn(),
    ...overrides,
  };
  const cache = createAuthServerCache(transport);
  const onDone = vi.fn();
  const onNotice = vi.fn();
  render(
    <I18nProvider value={{ locale: 'ko', dictionary: t }}>
      <AuthServerCacheProvider cache={cache}>
        <SettingsStoreProvider>
          <SecuritySection openAccountScreen={openAccountScreen} onNotice={onNotice} />
          <ChangePasswordSheet onDone={onDone} />
          <LogoutAllConfirmationSheet />
          <DeleteAccountSheet />
        </SettingsStoreProvider>
      </AuthServerCacheProvider>
    </I18nProvider>,
  );
  return { transport, onDone, onNotice, cache };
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

describe('비밀번호 폼의 규칙 (T269)', () => {
  const copy = t.settings.security;
  const tooShort = copy.changePassword.newTooShort({ min: 8 });
  const tooLong = copy.changePassword.newTooLong({ max: 128 });
  const input = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
  const pendingUntil = () => {
    const pending = Promise.withResolvers<void>();
    return { settle: pending.resolve, wait: vi.fn(() => pending.promise) };
  };
  const openDelete = async () => {
    await click(copy.deleteAccount.action);
    await click(copy.deleteAccount.continue);
  };

  it('비밀번호 변경: 제출하기 전에는 오류를 보이지 않고, 제출한 뒤에는 입력할 때마다 다시 본다', async () => {
    const { transport } = renderSecurity();
    await click(copy.changePassword.action);
    await type(copy.newPassword, 'short');
    fireEvent.blur(input(copy.newPassword));
    expect(screen.queryByText(tooShort)).toBeNull();

    await click(copy.changePassword.submit);
    expect(await screen.findByText(tooShort)).toBeTruthy();
    expect(screen.getByText(copy.changePassword.currentRequired)).toBeTruthy();

    await type(copy.newPassword, '1234567');
    expect(screen.getByText(tooShort)).toBeTruthy();
    await type(copy.newPassword, '12345678');
    await waitFor(() => expect(screen.queryByText(tooShort)).toBeNull());
    expect(screen.getByText(copy.changePassword.currentRequired)).toBeTruthy();
    await type(copy.newPassword, 'a'.repeat(129));
    expect(await screen.findByText(tooLong)).toBeTruthy();
    await type(copy.newPassword, 'a'.repeat(128));
    await waitFor(() => expect(screen.queryByText(tooLong)).toBeNull());
    await type(copy.currentPassword, 'x');
    await waitFor(() => expect(screen.queryByText(copy.changePassword.currentRequired)).toBeNull());
    expect(transport.changePassword).not.toHaveBeenCalled();
  });

  it('상한과 같은 길이의 비밀번호는 보낸다 (T407)', async () => {
    const { transport } = renderSecurity();
    await click(copy.changePassword.action);
    await type(copy.currentPassword, 'c'.repeat(1024));
    await type(copy.newPassword, 'n'.repeat(128));
    await click(copy.changePassword.submit);
    await waitFor(() => expect(transport.changePassword).toHaveBeenCalledTimes(1));
    expect(transport.changePassword).toHaveBeenCalledWith(
      expect.any(String),
      { currentPassword: 'c'.repeat(1024), newPassword: 'n'.repeat(128) },
      expect.any(AbortSignal),
    );
    await openDelete();
    await type(copy.currentPassword, 'd'.repeat(1024));
    await click(copy.deleteAccount.confirm);
    await waitFor(() =>
      expect(transport.deleteAccount).toHaveBeenCalledWith(
        expect.any(String),
        { password: 'd'.repeat(1024) },
        expect.any(AbortSignal),
      ),
    );
  });

  it('재확인 비밀번호가 1024자를 넘으면 보내지 않고 상한을 알린다', async () => {
    const reentryTooLong = t.auth.password.tooLong({ max: 1024 });
    const { transport } = renderSecurity();
    await click(copy.changePassword.action);
    await type(copy.currentPassword, 'a'.repeat(1025));
    await type(copy.newPassword, 'new-password');
    await click(copy.changePassword.submit);
    expect(await screen.findByText(reentryTooLong)).toBeTruthy();
    expect(transport.changePassword).not.toHaveBeenCalled();
    await click(t.settings.cancel);
    await waitFor(() => expect(screen.queryByLabelText(copy.newPassword)).toBeNull());

    await openDelete();
    await type(copy.currentPassword, 'a'.repeat(1025));
    await click(copy.deleteAccount.confirm);
    expect(await screen.findByText(reentryTooLong)).toBeTruthy();
    expect(transport.deleteAccount).not.toHaveBeenCalled();
  });

  it('비밀번호의 앞뒤 공백을 그대로 보낸다', async () => {
    const { transport } = renderSecurity();
    await click(copy.changePassword.action);
    await type(copy.currentPassword, ' old ');
    await type(copy.newPassword, '  new-pw  ');
    await click(copy.changePassword.submit);
    await waitFor(() => expect(transport.changePassword).toHaveBeenCalledTimes(1));
    expect(transport.changePassword).toHaveBeenCalledWith(
      expect.any(String),
      { currentPassword: ' old ', newPassword: '  new-pw  ' },
      expect.any(AbortSignal),
    );
    await openDelete();
    await type(copy.currentPassword, '   ');
    await click(copy.deleteAccount.confirm);
    await waitFor(() =>
      expect(transport.deleteAccount).toHaveBeenCalledWith(expect.any(String), { password: '   ' }, expect.any(AbortSignal)),
    );
  });

  it('비밀번호 변경: 보내는 동안에는 취소로 닫히지 않고, 성공하면 닫히며 다시 열면 비어 있다', async () => {
    const { settle, wait } = pendingUntil();
    const { onDone } = renderSecurity({ changePassword: wait });
    await click(copy.changePassword.action);
    await type(copy.currentPassword, 'old-password');
    await type(copy.newPassword, 'new-password');
    await click(copy.changePassword.submit);
    await waitFor(() => expect(wait).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: t.settings.cancel }).disabled).toBe(true));
    fireEvent.keyDown(input(copy.newPassword), { key: 'Escape' });
    expect(input(copy.newPassword).value).toBe('new-password');
    expect(onDone).not.toHaveBeenCalled();

    settle();
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByLabelText(copy.newPassword)).toBeNull());
    await click(copy.changePassword.action);
    await screen.findByLabelText(copy.newPassword);
    expect([input(copy.currentPassword).value, input(copy.newPassword).value]).toEqual(['', '']);
    await type(copy.newPassword, 'x');
    expect(screen.queryByText(tooShort)).toBeNull();
  });

  it('비밀번호 변경: 누른 직후의 두 번째 제출, 취소, Escape는 요청을 늘리거나 시트를 닫지 않는다', async () => {
    const { wait } = pendingUntil();
    renderSecurity({ changePassword: wait });
    await click(copy.changePassword.action);
    await type(copy.currentPassword, 'old-password');
    await type(copy.newPassword, 'new-password');
    const submit = screen.getByRole('button', { name: copy.changePassword.submit });
    const cancel = screen.getByRole('button', { name: t.settings.cancel });
    fireEvent.click(submit);
    fireEvent.click(submit);
    fireEvent.click(cancel);
    fireEvent.keyDown(input(copy.newPassword), { key: 'Escape' });
    await waitFor(() => expect(wait).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: t.settings.cancel }).disabled).toBe(true));
    expect(wait).toHaveBeenCalledTimes(1);
    expect(input(copy.newPassword).value).toBe('new-password');
  });

  it('서버 오류는 다시 입력하는 동안 남고, 취소하고 다시 열면 값과 오류가 모두 없다', async () => {
    renderSecurity({
      changePassword: async () => {
        throw trpcError('FORBIDDEN');
      },
    });
    await click(copy.changePassword.action);
    await type(copy.currentPassword, 'wrong-password');
    await type(copy.newPassword, 'new-password');
    await click(copy.changePassword.submit);
    await screen.findByRole('alert');
    await type(copy.currentPassword, 'wrong-passwor');
    await type(copy.newPassword, 'short');
    expect(await screen.findByText(tooShort)).toBeTruthy();
    expect(screen.getByText(copy.error.invalidPassword)).toBeTruthy();

    await click(t.settings.cancel);
    await waitFor(() => expect(screen.queryByLabelText(copy.newPassword)).toBeNull());
    await click(copy.changePassword.action);
    await screen.findByLabelText(copy.newPassword);
    expect([input(copy.currentPassword).value, input(copy.newPassword).value]).toEqual(['', '']);
    expect(screen.queryByText(tooShort)).toBeNull();
    expect(screen.queryByText(copy.error.invalidPassword)).toBeNull();
    await type(copy.newPassword, 'x');
    expect(screen.queryByText(tooShort)).toBeNull();
  });

  it('계정 삭제: 제출하기 전에는 오류가 없고, 입력하면 오류가 사라지며, 취소하고 다시 열면 경고 단계부터 비어 있다', async () => {
    const { transport } = renderSecurity();
    await openDelete();
    await type(copy.currentPassword, 'x');
    await type(copy.currentPassword, '');
    fireEvent.blur(input(copy.currentPassword));
    expect(screen.queryByText(copy.deleteAccount.passwordRequired)).toBeNull();
    await click(copy.deleteAccount.confirm);
    expect(await screen.findByText(copy.deleteAccount.passwordRequired)).toBeTruthy();
    await type(copy.currentPassword, 'x');
    await waitFor(() => expect(screen.queryByText(copy.deleteAccount.passwordRequired)).toBeNull());
    await click(t.settings.cancel);
    await waitFor(() => expect(screen.queryByLabelText(copy.currentPassword)).toBeNull());

    await openDelete();
    await screen.findByLabelText(copy.currentPassword);
    expect(input(copy.currentPassword).value).toBe('');
    expect(screen.queryByText(copy.deleteAccount.passwordRequired)).toBeNull();
    expect(transport.deleteAccount).not.toHaveBeenCalled();
  });

  it('계정 삭제: 서버 오류를 받고 취소한 뒤 다시 열면 그 오류가 없다', async () => {
    renderSecurity({
      deleteAccount: async () => {
        throw trpcError('FORBIDDEN');
      },
    });
    await openDelete();
    await type(copy.currentPassword, 'wrong-password');
    await click(copy.deleteAccount.confirm);
    expect((await screen.findByRole('alert')).textContent).toBe(copy.error.invalidPassword);
    await click(t.settings.cancel);
    await waitFor(() => expect(screen.queryByLabelText(copy.currentPassword)).toBeNull());
    await openDelete();
    await screen.findByLabelText(copy.currentPassword);
    expect(screen.queryByText(copy.error.invalidPassword)).toBeNull();
  });

  it('계정 삭제: 누른 직후의 두 번째 제출, 취소, Escape는 요청을 늘리거나 시트를 닫지 않는다', async () => {
    const { wait } = pendingUntil();
    renderSecurity({ deleteAccount: wait });
    await openDelete();
    await type(copy.currentPassword, 'password');
    const confirm = screen.getByRole('button', { name: copy.deleteAccount.confirm });
    const cancel = screen.getByRole('button', { name: t.settings.cancel });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    fireEvent.click(cancel);
    fireEvent.keyDown(input(copy.currentPassword), { key: 'Escape' });
    await waitFor(() => expect(wait).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: t.settings.cancel }).disabled).toBe(true));
    expect(wait).toHaveBeenCalledTimes(1);
    expect(input(copy.currentPassword).value).toBe('password');
  });

  it('서버 오류를 받은 뒤 다시 낼 때도 한 번만 보낸다', async () => {
    const changePassword = vi.fn(async () => {
      throw trpcError('FORBIDDEN');
    });
    renderSecurity({ changePassword });
    await click(copy.changePassword.action);
    await type(copy.currentPassword, 'wrong-password');
    await type(copy.newPassword, 'new-password');
    await click(copy.changePassword.submit);
    await screen.findByRole('alert');
    const submit = await screen.findByRole('button', { name: copy.changePassword.submit });
    fireEvent.click(submit);
    fireEvent.click(submit);
    await screen.findByRole('alert');
    await waitFor(() => expect(changePassword).toHaveBeenCalledTimes(2));
  });

  it('계정 삭제: 보내는 동안에는 취소로 닫히지 않고, 성공하면 닫히며 다시 열면 비어 있다', async () => {
    const { settle, wait } = pendingUntil();
    const { transport } = renderSecurity({ deleteAccount: wait });
    await openDelete();
    await type(copy.currentPassword, 'password');
    await click(copy.deleteAccount.confirm);
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: t.settings.cancel }).disabled).toBe(true));
    fireEvent.keyDown(input(copy.currentPassword), { key: 'Escape' });
    expect(input(copy.currentPassword).value).toBe('password');
    settle();
    await waitFor(() => expect(transport.signedOut).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await openDelete();
    await screen.findByLabelText(copy.currentPassword);
    expect(input(copy.currentPassword).value).toBe('');
    await type(copy.currentPassword, 'x');
    await type(copy.currentPassword, '');
    expect(screen.queryByText(copy.deleteAccount.passwordRequired)).toBeNull();
  });

  it('두 폼 모두 브라우저의 기본 제출을 막아 비밀번호를 주소에 싣지 않는다', async () => {
    const submit = (label: string) => fireEvent.submit(input(label).form as HTMLFormElement);
    renderSecurity();
    await click(copy.changePassword.action);
    await screen.findByLabelText(copy.newPassword);
    expect(submit(copy.newPassword)).toBe(false);
    await click(t.settings.cancel);
    await waitFor(() => expect(screen.queryByLabelText(copy.newPassword)).toBeNull());
    await openDelete();
    await screen.findByLabelText(copy.currentPassword);
    expect(submit(copy.currentPassword)).toBe(false);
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
      expect.any(String),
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
    const { transport } = renderSecurity();
    await click(t.settings.security.logoutAll.action);
    await click(t.settings.security.logoutAll.confirm);
    await waitFor(() => expect(transport.signedOut).toHaveBeenCalled());
    expect(transport.logoutAll).toHaveBeenCalledTimes(1);
  });

  it('계정 삭제: 경고 → 비밀번호 확인 2단계를 거쳐야 전송되고, 429면 시도 과다 문구', async () => {
    const deleteAccount = vi.fn(async () => {
      throw trpcError('TOO_MANY_REQUESTS');
    });
    const { transport } = renderSecurity({ deleteAccount });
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
    expect(transport.signedOut).not.toHaveBeenCalled();
  });

  it('계정 삭제 성공 시 로그인 화면으로 보낸다', async () => {
    const { transport } = renderSecurity();
    await click(t.settings.security.deleteAccount.action);
    await click(t.settings.security.deleteAccount.continue);
    await type(t.settings.security.currentPassword, 'password');
    await click(t.settings.security.deleteAccount.confirm);
    await waitFor(() => expect(transport.signedOut).toHaveBeenCalled());
    expect(transport.deleteAccount).toHaveBeenCalledWith(expect.any(String), { password: 'password' }, expect.any(AbortSignal));
  });
});

describe('앱 안에서는 비밀번호 변경과 계정 삭제를 앱 화면으로 연다 (T463)', () => {
  it('앱이 화면을 열면 웹 시트를 열지 않고 요청도 보내지 않는다', async () => {
    const openAccountScreen = vi.fn<OpenAccountScreen>(async () => 'cancelled');
    const { transport, onNotice } = renderSecurity({}, openAccountScreen);
    await click(t.settings.security.changePassword.action);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: t.settings.security.deleteAccount.action })).toHaveProperty('disabled', false),
    );
    await click(t.settings.security.deleteAccount.action);
    await waitFor(() => expect(openAccountScreen).toHaveBeenCalledTimes(2));
    expect(openAccountScreen.mock.calls).toEqual([['change-password'], ['delete-account']]);
    expect(screen.queryByLabelText(t.settings.security.currentPassword)).toBeNull();
    expect(screen.queryByText(t.settings.security.deleteAccount.warningTitle)).toBeNull();
    expect(transport.changePassword).not.toHaveBeenCalled();
    expect(onNotice).not.toHaveBeenCalledWith(expect.any(String));
  });

  it('앱에서 비밀번호를 바꾸면 웹과 같은 안내를 보인다', async () => {
    const { onNotice } = renderSecurity({}, async () => 'completed');
    await click(t.settings.security.changePassword.action);
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith(t.settings.security.changePassword.done));
  });

  it('앱에서 계정을 지우면 비밀번호 안내를 보이지 않는다', async () => {
    const openAccountScreen = vi.fn<OpenAccountScreen>(async () => 'completed');
    const { onNotice } = renderSecurity({}, openAccountScreen);
    await click(t.settings.security.deleteAccount.action);
    await waitFor(() => expect(openAccountScreen).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(screen.getByRole('button', { name: t.settings.security.deleteAccount.action })).toHaveProperty('disabled', false),
    );
    expect(onNotice).not.toHaveBeenCalledWith(expect.any(String));
  });

  it('다시 누르면 앞의 문구를 지운다', async () => {
    const answers: AccountOpen[] = ['failed', 'cancelled'];
    const { onNotice } = renderSecurity({}, async () => answers.shift() ?? 'cancelled');
    await click(t.settings.security.changePassword.action);
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith(t.settings.security.error.unexpected));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: t.settings.security.changePassword.action })).toHaveProperty('disabled', false),
    );
    await click(t.settings.security.changePassword.action);
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith(null));
    expect(answers).toEqual([]);
  });

  it('앱을 여는 일이 던지면 일반 오류 문구를 보이고 버튼을 다시 연다', async () => {
    const { onNotice } = renderSecurity({}, async () => {
      throw new Error('clear failed');
    });
    await click(t.settings.security.deleteAccount.action);
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith(t.settings.security.error.unexpected));
    expect(screen.getByRole('button', { name: t.settings.security.deleteAccount.action })).toHaveProperty('disabled', false);
  });

  it('앱이 답하지 못하면 일반 오류 문구를 보인다', async () => {
    const { onNotice } = renderSecurity({}, async () => 'failed');
    await click(t.settings.security.deleteAccount.action);
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith(t.settings.security.error.unexpected));
  });

  it('앱 화면이 열려 있는 동안에는 두 버튼을 다시 누를 수 없다', async () => {
    let answer: (value: 'cancelled') => void = () => {};
    const openAccountScreen = vi.fn<OpenAccountScreen>(() => new Promise((resolve) => (answer = resolve)));
    renderSecurity({}, openAccountScreen);
    await click(t.settings.security.changePassword.action);
    const buttons = [t.settings.security.changePassword.action, t.settings.security.deleteAccount.action].map((name) =>
      screen.getByRole('button', { name }),
    );
    for (const button of buttons) expect(button).toHaveProperty('disabled', true);
    answer('cancelled');
    await waitFor(() => expect(buttons[0]).toHaveProperty('disabled', false));
    expect(buttons[1]).toHaveProperty('disabled', false);
    expect(openAccountScreen).toHaveBeenCalledTimes(1);
  });
});
