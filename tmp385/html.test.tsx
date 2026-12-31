// @vitest-environment jsdom
import { writeFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { AuthServerCacheProvider } from '@/entities/auth/context';
import { createAuthServerCache } from '@/entities/auth/server-cache';
import { createSessionView } from '@/entities/auth/session-view';
import { SettingsScreen } from '@/features/auth/settings-screen';
import { SettingsStoreProvider } from '@/features/auth/settings-store';
import { getDictionary, I18nProvider } from '@/shared/i18n';

vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { back: vi.fn() } }) }));
const t = getDictionary('ko');
const s = t.settings.security;
const user = { id: 'u1', email: 'one@example.com', name: '하나' };
const out: string[] = [];
const caches: any[] = [];
const pause = () => act(() => new Promise((r) => setTimeout(r, 60)));
function snap(label: string) {
  const ids = new Map<string, string>();
  const norm = (x: string) => x.replace(/[«:_]r[0-9a-z]+[»:_]/g, (m) => { if (!ids.has(m)) ids.set(m, `ID${ids.size}`); return ids.get(m)!; });
  const el = document.activeElement as HTMLElement | null;
  const values = [...document.querySelectorAll('input')].map((i) => `${i.name}=${i.value}`).join(',');
  out.push(`### ${label}`, `focus: ${norm(el?.outerHTML.slice(0, 160) ?? '')} | ${el?.textContent?.slice(0, 40)}`, `values: ${values}`);
  out.push(...norm(document.body.innerHTML).replace(/></g, '>\n<').split('\n'));
}
const sheets = [
  { name: 'logout', open: t.settings.logout.action, submit: t.settings.logout.confirm, pw: [] },
  { name: 'logoutAll', open: s.logoutAll.action, submit: s.logoutAll.confirm, pw: [] },
  { name: 'changePassword', open: s.changePassword.action, submit: s.changePassword.submit, pw: [s.currentPassword, s.newPassword] },
  { name: 'deleteAccount', open: s.deleteAccount.action, next: s.deleteAccount.continue, submit: s.deleteAccount.confirm, pw: [s.currentPassword] },
];
afterEach(async () => { cleanup(); await Promise.all(caches.splice(0).map((c) => c.dispose())); });
it.each(sheets)('$name', async (sheet) => {
  const calls: string[] = [];
  let answer = Promise.withResolvers<void>();
  const send = (n: string) => (input?: unknown) => { calls.push(`${n}(${JSON.stringify(input)})`); return answer.promise; };
  const cache = createAuthServerCache({
    getCurrentUser: async () => ({ user }), login: async () => user, signup: async () => user,
    logout: send('logout'), changePassword: send('changePassword'), logoutAll: send('logoutAll'), deleteAccount: send('deleteAccount'),
    clearUserData: async () => {}, accountChanged: () => {}, signedOut: () => { calls.push('signedOut'); },
  } as any);
  cache.provideView(createSessionView);
  caches.push(cache);
  render(
    <I18nProvider value={{ locale: 'ko', dictionary: t }}><AuthServerCacheProvider cache={cache}><SettingsStoreProvider>
      <Suspense fallback={null}><SettingsScreen /></Suspense>
    </SettingsStoreProvider></AuthServerCacheProvider></I18nProvider>,
  );
  const opener = await screen.findByRole('button', { name: sheet.open });
  const mark = (x: string) => { snap(`${sheet.name}: ${x}`); out.push(`calls: ${calls.join(' ')}`); };
  const open = async () => { opener.focus(); fireEvent.click(opener); await screen.findByRole('dialog'); await pause(); };
  const next = async () => { if (sheet.next) { fireEvent.click(screen.getByRole('button', { name: sheet.next })); await pause(); } };
  const fill = async () => { for (const l of sheet.pw) fireEvent.change(await within(screen.getByRole('dialog')).findByLabelText(l), { target: { value: 'password' } }); };
  const submit = async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: sheet.submit })); await pause(); };
  mark('처음');
  await open(); mark('열림');
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' }); await pause(); mark('Escape로 닫음');
  await open(); await next(); mark('확인 단계');
  if (sheet.pw.length) { await submit(); mark('빈 칸으로 제출'); }
  await fill(); await submit(); mark('보내는 중');
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '취소' })); await pause(); mark('보내는 중 닫기를 누름');
  answer.reject(new TypeError('Failed to fetch')); await pause(); mark('실패');
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '취소' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); await pause(); mark('실패 뒤 취소');
  answer = Promise.withResolvers<void>();
  await open(); await next(); mark('다시 엶');
  await fill(); await submit(); answer.resolve();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); await pause(); mark('성공');
  writeFileSync(`${process.env.HTML_OUT}.${sheet.name}`, `${out.splice(0).join('\n')}\n`);
});
