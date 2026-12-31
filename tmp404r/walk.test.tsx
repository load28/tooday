// @vitest-environment jsdom
import { writeFileSync } from 'node:fs';
import { TRPCClientError } from '@trpc/client';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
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
const caches: any[] = [];
afterEach(async () => { cleanup(); await Promise.all(caches.splice(0).map((c) => c.dispose())); });
const rng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
const trpc = (data: object) => new TRPCClientError('x', { result: { error: { message: 'x', code: -1, data } } as any });
const errors: [string, () => Error][] = [
  ['network', () => new TypeError('Failed to fetch')],
  ['INVALID_PASSWORD', () => trpc({ appCode: 'INVALID_PASSWORD', code: 'FORBIDDEN' })],
  ['RATE_LIMITED', () => trpc({ appCode: 'RATE_LIMITED', code: 'TOO_MANY_REQUESTS' })],
  ['PASSWORD_UNCHANGED', () => trpc({ appCode: 'PASSWORD_UNCHANGED', code: 'UNPROCESSABLE_CONTENT' })],
  ['PASSWORD_TOO_COMMON', () => trpc({ appCode: 'PASSWORD_TOO_COMMON', code: 'UNPROCESSABLE_CONTENT' })],
  ['SERVER_BUSY', () => trpc({ appCode: 'SERVER_BUSY', code: 'SERVICE_UNAVAILABLE' })],
];
const openers = [t.settings.logout.action, s.logoutAll.action, s.changePassword.action, s.deleteAccount.action];
const confirms = [t.settings.logout.confirm, s.logoutAll.confirm, s.changePassword.submit, s.deleteAccount.continue, s.deleteAccount.confirm];
const out: object[] = [];
const seeds = Array.from({ length: Number(process.env.SEEDS ?? 60) }, (_, i) => i + 1);
it.each(seeds)('seed %i', async (seed) => {
  const rand = rng(seed * 7919);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)] as T;
  const calls: string[] = [];
  const pending: PromiseWithResolvers<void>[] = [];
  const send = (n: string) => (input?: unknown) => { calls.push(`${n}(${JSON.stringify(input)})`); const p = Promise.withResolvers<void>(); pending.push(p); return p.promise; };
  const cache = createAuthServerCache({
    getCurrentUser: async () => ({ user }), login: async () => user, signup: async () => user,
    logout: send('logout'), changePassword: send('changePassword'), logoutAll: send('logoutAll'), deleteAccount: send('deleteAccount'),
    clearUserData: async () => { calls.push('clearUserData'); }, accountChanged: () => { calls.push('accountChanged'); }, signedOut: () => { calls.push('signedOut'); },
  } as any);
  cache.provideView(createSessionView); caches.push(cache);
  render(<I18nProvider value={{ locale: 'ko', dictionary: t }}><AuthServerCacheProvider cache={cache}><SettingsStoreProvider><Suspense fallback={null}><SettingsScreen /></Suspense></SettingsStoreProvider></AuthServerCacheProvider></I18nProvider>);
  const settle = async () => { let before = ''; let quiet = 0; for (let i = 0; i < 40 && quiet < 4; i++) { await act(() => new Promise((r) => setTimeout(r, 20))); const now = document.body.innerHTML; quiet = now === before ? quiet + 1 : 0; before = now; } };
  const buttons = () => [...document.querySelectorAll('button')];
  const dialog = () => document.querySelector<HTMLElement>('[role=dialog]');
  const inDialog = (names: string[]) => [...(dialog()?.querySelectorAll('button') ?? [])].find((b) => names.some((n) => b.textContent?.startsWith(n)));
  await waitFor(() => expect(buttons().length).toBeGreaterThan(3));
  const snap = (op: string) => {
    const ids = new Map<string, string>();
    const norm = (x: string) => x.replace(/[«:_]r[0-9a-z]+[»:_]/g, (m) => { if (!ids.has(m)) ids.set(m, `ID${ids.size}`); return ids.get(m)!; });
    const html = norm(document.body.innerHTML);
    const el = document.activeElement as HTMLElement;
    out.push({ seed, op, html, focus: norm(el.outerHTML.slice(0, 300)), values: [...document.querySelectorAll('input')].map((i) => `${i.name}=${i.value}`), calls: [...calls],
      state: [dialog()?.getAttribute('aria-label') ?? '-', inDialog(['취소'])?.disabled ? 'pending' : 'idle', dialog()?.innerHTML.match(/x2b8uid">[^<]*/)?.length ? 'err' : ''].join('|') });
  };
  snap('start');
  for (let step = 0; step < 26; step++) {
    let op = '';
    const d = dialog();
    if (!d) { const name = pick(openers); op = `open ${name}`; const b = buttons().find((x) => x.textContent === name)!; b.focus(); fireEvent.click(b); }
    else {
      const inputs = [...d.querySelectorAll('input')];
      const choices = ['confirm', 'confirm', 'cancel', 'escape', 'double', 'outside', ...(inputs.length ? ['fill', 'fill', 'fill', 'short', 'clear', 'enter'] : []), ...(pending.length ? ['resolve', 'reject', 'reject', 'reject', 'reject'] : [])];
      op = pick(choices);
      const go = inDialog(confirms);
      if (op === 'confirm' && go) { go.focus(); fireEvent.click(go); }
      if (op === 'double' && go) { fireEvent.click(go); fireEvent.click(go); const c = inDialog(['취소']); if (c) fireEvent.click(c); }
      if (op === 'cancel') fireEvent.click(inDialog(['취소'])!);
      if (op === 'escape') fireEvent.keyDown(d, { key: 'Escape' });
      if (op === 'outside') { fireEvent.pointerDown(document.body, { button: 0 }); fireEvent.click(document.body); }
      if (op === 'fill') for (const i of inputs) fireEvent.change(i, { target: { value: 'password-1' } });
      if (op === 'short') fireEvent.change(pick(inputs), { target: { value: 'a' } });
      if (op === 'clear') fireEvent.change(pick(inputs), { target: { value: '' } });
      if (op === 'enter') { const f = d.querySelector('form')!; f.requestSubmit(d.querySelector<HTMLButtonElement>('button[type=submit]')); }
      if (op === 'resolve') { op = 'resolve'; pending.shift()!.resolve(); }
      if (op === 'reject') { const [n, make] = pick(errors); op = `reject ${n}`; pending.shift()!.reject(make()); }
    }
    await settle();
    snap(op);
  }
  writeFileSync(process.env.OUT!, out.map((x) => JSON.stringify(x)).join('\n'));
}, 120000);
