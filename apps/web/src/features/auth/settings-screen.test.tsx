// @vitest-environment jsdom
import { onlineManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { User } from '@tooday/shared';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthServerCacheProvider } from '@/entities/auth/context';
import { type AuthServerCache, type AuthTransport, createAuthServerCache } from '@/entities/auth/server-cache';
import { createSessionView } from '@/entities/auth/session-view';
import { SettingsScreen } from '@/features/auth/settings-screen';
import { SettingsStoreProvider } from '@/features/auth/settings-store';
import { getDictionary, I18nProvider } from '@/shared/i18n';

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({ history: { back: vi.fn() } }),
}));

const t = getDictionary('ko');
const { logout, security } = t.settings;
const user: User = { id: 'u1', email: 'one@example.com', name: '하나' };
const caches: AuthServerCache[] = [];

function renderSettings() {
  const send = vi.fn(async (_request: string) => {
    if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
  });
  const signedOut = vi.fn();
  const transport: AuthTransport = {
    getCurrentUser: async () => ({ user }),
    login: async () => user,
    signup: async () => user,
    logout: () => send('logout'),
    changePassword: () => send('changePassword'),
    logoutAll: () => send('logoutAll'),
    deleteAccount: () => send('deleteAccount'),
    clearUserData: async () => {},
    accountChanged: () => {},
    signedOut,
  };
  const cache = createAuthServerCache(transport);
  cache.provideView(createSessionView);
  caches.push(cache);
  render(
    <I18nProvider value={{ locale: 'ko', dictionary: t }}>
      <AuthServerCacheProvider cache={cache}>
        <SettingsStoreProvider>
          <Suspense fallback={null}>
            <SettingsScreen openAccountScreen={async () => 'not-in-app'} />
          </Suspense>
        </SettingsStoreProvider>
      </AuthServerCacheProvider>
    </I18nProvider>,
  );
  return { send, signedOut };
}

const sheets = [
  {
    name: '로그아웃',
    request: 'logout',
    open: logout.action,
    submit: logout.confirm,
    error: logout.error,
    passwords: [],
  },
  {
    name: '모든 기기 로그아웃',
    request: 'logoutAll',
    open: security.logoutAll.action,
    submit: security.logoutAll.confirm,
    error: security.error.unexpected,
    passwords: [],
  },
  {
    name: '비밀번호 변경',
    request: 'changePassword',
    open: security.changePassword.action,
    submit: security.changePassword.submit,
    error: security.error.unexpected,
    passwords: [security.currentPassword, security.newPassword],
  },
  {
    name: '계정 삭제',
    request: 'deleteAccount',
    open: security.deleteAccount.action,
    next: security.deleteAccount.continue,
    submit: security.deleteAccount.confirm,
    error: security.error.unexpected,
    passwords: [security.currentPassword],
  },
];

async function openAndSubmit(sheet: (typeof sheets)[number]) {
  fireEvent.click(await screen.findByRole('button', { name: sheet.open }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.queryByRole('alert')).toBeNull();
  if (sheet.next) fireEvent.click(dialog.getByRole('button', { name: sheet.next }));
  for (const label of sheet.passwords) {
    fireEvent.change(await dialog.findByLabelText(label), { target: { value: 'password' } });
  }
  fireEvent.click(await dialog.findByRole('button', { name: sheet.submit }));
  return dialog;
}

afterEach(async () => {
  cleanup();
  onlineManager.setOnline(true);
  await Promise.all(caches.splice(0).map((cache) => cache.dispose()));
});

describe('오프라인에서 확인을 누른 설정의 시트 (T273)', () => {
  it.each(sheets)('$name: 오류 문구를 보이고 닫을 수 있으며, 온라인이 된 뒤 다시 하면 된다', async (sheet) => {
    const { send, signedOut } = renderSettings();
    onlineManager.setOnline(false);
    const dialog = await openAndSubmit(sheet);
    expect((await dialog.findByRole('alert')).textContent).toBe(sheet.error);
    const cancel = dialog.getByRole<HTMLButtonElement>('button', { name: t.settings.cancel });
    await waitFor(() => expect(cancel.disabled).toBe(false));
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    act(() => onlineManager.setOnline(true));
    expect(send).toHaveBeenCalledTimes(1);
    expect(signedOut).not.toHaveBeenCalled();

    await openAndSubmit(sheet);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(send).toHaveBeenCalledTimes(2);
  });
});

it.each(sheets)('$name: 답을 기다리는 동안 Escape를 눌러도 시트가 열려 있고, 성공하면 닫힌다 (T321)', async (sheet) => {
  const { send } = renderSettings();
  const answer = Promise.withResolvers<void>();
  send.mockReturnValueOnce(answer.promise);
  await openAndSubmit(sheet);
  await waitFor(() => expect(send.mock.calls).toEqual([[sheet.request]]));
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(screen.getByRole('dialog').dataset.state).toBe('open');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: t.settings.cancel }).disabled).toBe(true);

  answer.resolve();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});
