// @vitest-environment jsdom
import { onlineManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { User } from '@tooday/shared';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthServerCacheProvider } from '@/entities/auth/context';
import { type AuthServerCache, type AuthTransport, createAuthServerCache } from '@/entities/auth/server-cache';
import { SettingsScreen } from '@/features/auth/settings-screen';
import { SettingsStoreProvider } from '@/features/auth/settings-store';
import { getDictionary, I18nProvider } from '@/shared/i18n';

const mocks = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
  useRouter: () => ({ history: { back: vi.fn() } }),
}));

const t = getDictionary('ko');
const { logout, security } = t.settings;
const user: User = { id: 'u1', email: 'one@example.com', name: '하나' };
const caches: AuthServerCache[] = [];

function renderSettings() {
  const send = vi.fn(async () => {
    if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
  });
  const transport: AuthTransport = {
    getCurrentUser: async () => ({ user }),
    login: async () => user,
    signup: async () => user,
    logout: send,
    changePassword: send,
    logoutAll: send,
    deleteAccount: send,
    clearUserData: async () => {},
    accountChanged: () => {},
  };
  const cache = createAuthServerCache(transport);
  caches.push(cache);
  render(
    <I18nProvider value={{ locale: 'ko', dictionary: t }}>
      <AuthServerCacheProvider cache={cache}>
        <SettingsStoreProvider>
          <Suspense fallback={null}>
            <SettingsScreen />
          </Suspense>
        </SettingsStoreProvider>
      </AuthServerCacheProvider>
    </I18nProvider>,
  );
  return send;
}

const sheets = [
  {
    name: '로그아웃',
    open: logout.action,
    submit: logout.confirm,
    cancel: logout.cancel,
    error: logout.error,
    passwords: [],
  },
  {
    name: '모든 기기 로그아웃',
    open: security.logoutAll.action,
    submit: security.logoutAll.confirm,
    cancel: security.cancel,
    error: security.error.unexpected,
    passwords: [],
  },
  {
    name: '비밀번호 변경',
    open: security.changePassword.action,
    submit: security.changePassword.submit,
    cancel: security.cancel,
    error: security.error.unexpected,
    passwords: [security.currentPassword, security.newPassword],
  },
  {
    name: '계정 삭제',
    open: security.deleteAccount.action,
    next: security.deleteAccount.continue,
    submit: security.deleteAccount.confirm,
    cancel: security.cancel,
    error: security.error.unexpected,
    passwords: [security.currentPassword],
  },
];

afterEach(async () => {
  cleanup();
  onlineManager.setOnline(true);
  mocks.navigate.mockReset();
  await Promise.all(caches.splice(0).map((cache) => cache.dispose()));
});

describe('오프라인에서 확인을 누른 설정의 시트 (T273)', () => {
  it.each(sheets)('$name: 오류 문구를 보이고 닫을 수 있으며, 온라인이 된 뒤 다시 하면 된다', async (sheet) => {
    const send = renderSettings();
    const openAndSubmit = async () => {
      fireEvent.click(await screen.findByRole('button', { name: sheet.open }));
      const dialog = within(await screen.findByRole('dialog'));
      if (sheet.next) fireEvent.click(dialog.getByRole('button', { name: sheet.next }));
      for (const label of sheet.passwords) {
        fireEvent.change(await dialog.findByLabelText(label), { target: { value: 'password' } });
      }
      fireEvent.click(await dialog.findByRole('button', { name: sheet.submit }));
      return dialog;
    };

    onlineManager.setOnline(false);
    const dialog = await openAndSubmit();
    expect(await dialog.findByText(sheet.error)).toBeTruthy();
    const cancel = dialog.getByRole<HTMLButtonElement>('button', { name: sheet.cancel });
    await waitFor(() => expect(cancel.disabled).toBe(false));
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    act(() => onlineManager.setOnline(true));
    expect(send).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).not.toHaveBeenCalled();

    await openAndSubmit();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(send).toHaveBeenCalledTimes(2);
  });
});
