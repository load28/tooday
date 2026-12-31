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
  const send = vi.fn(async () => {
    if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
  });
  const signedOut = vi.fn();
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
            <SettingsScreen />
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
    open: logout.action,
    submit: logout.confirm,
    cancel: '취소',
    error: logout.error,
    passwords: [],
  },
  {
    name: '모든 기기 로그아웃',
    open: security.logoutAll.action,
    submit: security.logoutAll.confirm,
    cancel: '취소',
    error: security.error.unexpected,
    passwords: [],
  },
  {
    name: '비밀번호 변경',
    open: security.changePassword.action,
    submit: security.changePassword.submit,
    cancel: '취소',
    error: security.error.unexpected,
    passwords: [security.currentPassword, security.newPassword],
  },
  {
    name: '계정 삭제',
    open: security.deleteAccount.action,
    next: security.deleteAccount.continue,
    submit: security.deleteAccount.confirm,
    cancel: '취소',
    error: security.error.unexpected,
    passwords: [security.currentPassword],
  },
];

async function openAndSubmit(sheet: (typeof sheets)[number]) {
  fireEvent.click(await screen.findByRole('button', { name: sheet.open }));
  const dialog = within(await screen.findByRole('dialog'));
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


const html = () => (document.querySelector('[role=dialog]')?.outerHTML ?? '없음').replace(/ (id|for|aria-labelledby|aria-describedby|aria-controls)="[^"]*"/g, '').replace(/></g, '>\n<');
it.each(sheets)('$name', async (sheet) => {
  renderSettings();
  const print = (state: string) => console.log(html().split('\n').map((line) => `HTML ${sheet.name} ${state} ${line}`).join('\n'));
  print('닫힘');
  fireEvent.click(await screen.findByRole('button', { name: sheet.open }));
  await screen.findByRole('dialog');
  await waitFor(() => expect(document.querySelector('[role=dialog]')?.getAttribute('data-state')).toBe('open'));
  print('열림');
  if (sheet.next) { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: sheet.next })); await screen.findByLabelText(sheet.passwords[0] as string); print('둘째'); fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '취소' })); await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); }
  onlineManager.setOnline(false);
  const dialog = await openAndSubmit(sheet);
  print('보내는 중');
  await dialog.findByText(sheet.error);
  await waitFor(() => expect(dialog.getByRole<HTMLButtonElement>('button', { name: '취소' }).disabled).toBe(false));
  print('실패');
});
