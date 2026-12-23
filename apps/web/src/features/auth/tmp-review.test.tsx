// @vitest-environment jsdom
import { onlineManager } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TRPCClientError } from '@trpc/client';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthServerCacheProvider } from '@/entities/auth/context';
import { createAuthServerCache } from '@/entities/auth/server-cache';
import * as next from '@/features/auth/settings-security';
import { SettingsStoreProvider } from '@/features/auth/settings-store';
import * as old from '@/features/auth/tmp-old-security';
import { getDictionary, I18nProvider } from '@/shared/i18n';

const t = getDictionary('ko');
const c = t.settings.security;
const user = { id: 'u1', email: 'one@example.com', name: 'one' };
const denied = () => TRPCClientError.from({ error: { message: 'x', code: -32_000, data: { code: 'FORBIDDEN' } } } as any);
const task = () =>
  new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(0);
  });
const input = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = async (label: string, value: string) => fireEvent.change(await screen.findByLabelText(label), { target: { value } });
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const openDelete = async () => {
  await click(c.deleteAccount.action);
  await click(c.deleteAccount.continue);
};
function mount(sheets: typeof next, overrides: object, strict = false) {
  const cache = createAuthServerCache({
    getCurrentUser: async () => ({ user }),
    login: async () => user,
    signup: async () => user,
    logout: async () => {},
    logoutAll: async () => {},
    changePassword: async () => {},
    deleteAccount: async () => {},
    clearUserData: async () => {},
    ...overrides,
  } as any);
  const onDone = vi.fn();
  const leave = vi.fn(async () => {});
  const tree = (
    <I18nProvider value={{ locale: 'ko', dictionary: t }}>
      <AuthServerCacheProvider cache={cache}>
        <SettingsStoreProvider>
          <next.SecuritySection />
          <sheets.ChangePasswordSheet onDone={onDone} />
          <sheets.DeleteAccountSheet navigateToLogin={leave} />
        </SettingsStoreProvider>
      </AuthServerCacheProvider>
    </I18nProvider>
  );
  return { onDone, leave, ...render(strict ? <StrictMode>{tree}</StrictMode> : tree) };
}
afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
});

describe.each([
  ['old', old as unknown as typeof next],
  ['new', next],
])('%s', (_name, sheets) => {
  it('A delete success then reopen: empty value', async () => {
    const { leave } = mount(sheets, {});
    await openDelete();
    await type(c.currentPassword, 'value-one');
    await click(c.deleteAccount.confirm);
    await waitFor(() => expect(leave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await openDelete();
    await screen.findByLabelText(c.currentPassword);
    expect(input(c.currentPassword).value).toBe('');
  });
  it('A2 delete success then reopen: no stale error', async () => {
    const { leave } = mount(sheets, {});
    await openDelete();
    await type(c.currentPassword, 'value-one');
    await click(c.deleteAccount.confirm);
    await waitFor(() => expect(leave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await openDelete();
    await screen.findByLabelText(c.currentPassword);
    expect(screen.queryByText(c.deleteAccount.passwordRequired)).toBeNull();
  });
  it('B native submit is prevented', async () => {
    mount(sheets, {});
    await click(c.changePassword.action);
    await screen.findByLabelText(c.newPassword);
    expect(fireEvent.submit(document.querySelector('form') as HTMLFormElement)).toBe(false);
    await click(c.cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await openDelete();
    await screen.findByLabelText(c.currentPassword);
    expect(fireEvent.submit(document.querySelector('form') as HTMLFormElement)).toBe(false);
  });
  it('C unmount while sending, then failure: nothing unhandled, nothing logged', async () => {
    const seen: unknown[] = [];
    const on = (e: unknown) => seen.push(e);
    process.on('unhandledRejection', on);
    const log = vi.spyOn(console, 'error').mockImplementation((...a) => void seen.push(a));
    const { promise, reject } = Promise.withResolvers<void>();
    const { unmount } = mount(sheets, { changePassword: () => promise });
    await click(c.changePassword.action);
    await type(c.currentPassword, 'value-one');
    await type(c.newPassword, 'value-two');
    await click(c.changePassword.submit);
    await task();
    unmount();
    reject(denied());
    await new Promise((r) => setTimeout(r, 30));
    process.off('unhandledRejection', on);
    log.mockRestore();
    expect(seen).toEqual([]);
  });
  it('D invalid submit: next task has no loading, focus kept, close works', async () => {
    mount(sheets, {});
    await click(c.changePassword.action);
    await screen.findByLabelText(c.newPassword);
    const submit = screen.getByRole<HTMLButtonElement>('button', { name: c.changePassword.submit });
    submit.focus();
    fireEvent.click(submit);
    await task();
    expect(document.querySelector('[data-loading]')).toBeNull();
    expect(document.activeElement).toBe(submit);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: c.cancel }).disabled).toBe(false);
    expect(screen.getByText(c.changePassword.currentRequired)).toBeTruthy();
    expect(input(c.currentPassword).getAttribute('aria-invalid')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: c.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('E StrictMode: one request, closes, reopens empty', async () => {
    const changePassword = vi.fn(async () => {});
    const { onDone } = mount(sheets, { changePassword }, true);
    await click(c.changePassword.action);
    await type(c.currentPassword, 'value-one');
    await type(c.newPassword, 'value-two');
    await click(c.changePassword.submit);
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(changePassword).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await click(c.changePassword.action);
    await screen.findByLabelText(c.newPassword);
    expect([input(c.currentPassword).value, input(c.newPassword).value]).toEqual(['', '']);
  });
  it('F offline: stays sending and closed to cancel, sends once when back online', async () => {
    const deleteAccount = vi.fn(async () => {});
    onlineManager.setOnline(false);
    const { leave } = mount(sheets, { deleteAccount });
    await openDelete();
    await type(c.currentPassword, 'value-one');
    await click(c.deleteAccount.confirm);
    await new Promise((r) => setTimeout(r, 30));
    expect(deleteAccount).toHaveBeenCalledTimes(0);
    expect(document.querySelector('[data-loading]')).not.toBeNull();
    fireEvent.keyDown(input(c.currentPassword), { key: 'Escape' });
    expect(input(c.currentPassword).value).toBe('value-one');
    onlineManager.setOnline(true);
    await new Promise((r) => setTimeout(r, 30));
    console.log('F', _name, 'requests after online', deleteAccount.mock.calls.length, 'left', leave.mock.calls.length);
  });
  it('G edits while sending survive a failure', async () => {
    const { promise, reject } = Promise.withResolvers<void>();
    mount(sheets, { changePassword: () => promise });
    await click(c.changePassword.action);
    await type(c.currentPassword, 'value-one');
    await type(c.newPassword, 'value-two');
    await click(c.changePassword.submit);
    await task();
    await type(c.newPassword, 'short');
    expect(await screen.findByText(c.changePassword.newTooShort({ min: 8 }))).toBeTruthy();
    reject(denied());
    expect((await screen.findByRole('alert')).textContent).toBe(c.error.invalidPassword);
    expect(input(c.newPassword).value).toBe('short');
  });
  it('H the typed value reaches neither window events, storage, url nor console', async () => {
    const said: string[] = [];
    const safe = (v: unknown) => {
      const met = new WeakSet();
      return (
        JSON.stringify(v, (_k, x) => {
          if (typeof x === 'function' || x instanceof Node) return undefined;
          if (typeof x === 'object' && x) {
            if (met.has(x)) return undefined;
            met.add(x);
          }
          return x;
        }) ?? ''
      );
    };
    const dispatch = vi.spyOn(window, 'dispatchEvent').mockImplementation((e) => {
      said.push(`${e.type} ${safe((e as CustomEvent).detail)}`);
      return EventTarget.prototype.dispatchEvent.call(window, e);
    });
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((k) =>
      vi.spyOn(console, k).mockImplementation((...a) => void said.push(`console ${safe(a)}`)),
    );
    mount(sheets, { changePassword: async () => Promise.reject(denied()) });
    await click(c.changePassword.action);
    await type(c.currentPassword, 'value-one');
    await type(c.newPassword, 'value-two');
    await click(c.changePassword.submit);
    await screen.findByRole('alert');
    await new Promise((r) => setTimeout(r, 1200));
    dispatch.mockRestore();
    for (const s of spies) s.mockRestore();
    said.push(location.href, safe({ ...localStorage }), safe({ ...sessionStorage }));
    console.log('H', _name, [...new Set(said.map((s) => s.slice(0, 60)))].join(' | '));
    expect(said.filter((s) => /value-(one|two)/.test(s))).toEqual([]);
  });
  it('I two sheets keep their own state', async () => {
    mount(sheets, { changePassword: async () => Promise.reject(denied()) });
    await click(c.changePassword.action);
    await type(c.currentPassword, 'value-one');
    await type(c.newPassword, 'value-two');
    await click(c.changePassword.submit);
    await screen.findByRole('alert');
    await click(c.cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await openDelete();
    await screen.findByLabelText(c.currentPassword);
    expect(input(c.currentPassword).value).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
