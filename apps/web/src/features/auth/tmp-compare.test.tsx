// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TRPCClientError } from '@trpc/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthServerCacheProvider } from '@/entities/auth/context';
import { createAuthServerCache } from '@/entities/auth/server-cache';
import * as next from '@/features/auth/settings-security';
import { SettingsStoreProvider } from '@/features/auth/settings-store';
import * as old from '@/features/auth/tmp-old-security';
import { getDictionary, I18nProvider } from '@/shared/i18n';

const t = getDictionary('ko');
const c = t.settings.security;
const env = (globalThis as any).process.env;
const SEED = Number(env.CMP_SEED ?? 0);
const COUNT = Number(env.CMP_COUNT ?? 40);
const STEPS = Number(env.CMP_STEPS ?? 14);

type Step = { kind: string; arg?: string };
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};
const currents = ['', ' ', 'x', 'old-value', 'a'.repeat(1024)];
const nexts = ['', 'short', '1234567', '12345678', '  padded ', 'b'.repeat(128), 'b'.repeat(129)];
const weighted: [string, number][] = [
  ['open-change', 2],
  ['open-delete', 2],
  ['continue', 3],
  ['type-current', 5],
  ['type-new', 5],
  ['blur', 1],
  ['focus', 1],
  ['submit-click', 6],
  ['submit-form', 2],
  ['cancel', 1.2],
  ['escape', 0.8],
  ['ok', 2],
  ['fail', 3],
];
function plan(seed: number): Step[] {
  const r = rng(seed * 7919 + 13);
  const total = weighted.reduce((sum, [, w]) => sum + w, 0);
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)] as T;
  const steps: Step[] = r() < 0.6 ? [{ kind: 'open-change' }] : [{ kind: 'open-delete' }, { kind: 'continue' }];
  while (steps.length < STEPS) {
    let at = r() * total;
    const kind = (weighted.find(([, w]) => (at -= w) < 0) ?? weighted[0]!)[0];
    const arg =
      kind === 'type-current'
        ? pick(currents)
        : kind === 'type-new'
          ? pick(nexts)
          : kind === 'fail'
            ? pick(['FORBIDDEN', 'TOO_MANY_REQUESTS', 'UNPROCESSABLE_CONTENT', 'offline'])
            : kind === 'blur' || kind === 'focus'
              ? pick(['current', 'new'])
              : undefined;
    steps.push({ kind, arg });
  }
  return steps;
}

const seen: Record<string, number> = {};
const count = (key: string) => {
  seen[key] = (seen[key] ?? 0) + 1;
};

function snapshot() {
  const ids = new Map<string, string>();
  const known = [...document.querySelectorAll('[id]')].map((e) => e.id);
  known.forEach((id) => {
    if (!ids.has(id)) ids.set(id, `#${ids.size}`);
  });
  const parts = [...document.body.querySelectorAll('*')].map((e) => {
    const attrs = [...e.attributes]
      .map((a) => {
        const value = a.value
          .split(' ')
          .map((v) => ids.get(v) ?? (/«|_r_|:r/.test(v) ? v.replace(/«[^»]*»|_r_\w+_|:r\w+:/g, '#x') : v))
          .join(' ');
        return `${a.name}=${value}`;
      })
      .sort()
      .join(' ');
    const own = [...e.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent)
      .join('|');
    const live = e instanceof HTMLInputElement ? ` value=${e.value} max=${e.maxLength}` : '';
    const focus = document.activeElement === e ? ' FOCUSED' : '';
    return `<${e.tagName} ${attrs}>${own}${live}${focus}`;
  });
  return parts.join('\n');
}

async function run(sheets: typeof next, steps: Step[], tally: boolean) {
  const log: string[] = [];
  let step = -1;
  const waiting: { ok: () => void; fail: (e: unknown) => void }[] = [];
  const send = (name: string) => (input: unknown) => {
    log.push(`${step} ${name} ${JSON.stringify(input)}`);
    if (tally) count(name);
    return new Promise<void>((ok, fail) => waiting.push({ ok, fail }));
  };
  const cache = createAuthServerCache({
    getCurrentUser: async () => ({ user: { id: 'u1', email: 'one@example.com', name: 'one' } }),
    login: async () => ({ id: 'u1', email: 'one@example.com', name: 'one' }),
    signup: async () => ({ id: 'u1', email: 'one@example.com', name: 'one' }),
    logout: async () => {},
    logoutAll: async () => {},
    changePassword: send('changePassword') as any,
    deleteAccount: send('deleteAccount') as any,
    clearUserData: async () => {
      log.push(`${step} clearUserData`);
    },
  });
  const leave = async () => {
    log.push(`${step} navigate`);
    if (tally) count('navigate');
  };
  render(
    <I18nProvider value={{ locale: 'ko', dictionary: t }}>
      <AuthServerCacheProvider cache={cache}>
        <SettingsStoreProvider>
          <next.SecuritySection />
          <sheets.ChangePasswordSheet
            onDone={(m) => {
              log.push(`${step} done ${m}`);
              if (tally) count('done');
            }}
          />
          <sheets.DeleteAccountSheet navigateToLogin={leave} />
        </SettingsStoreProvider>
      </AuthServerCacheProvider>
    </I18nProvider>,
  );
  const trace: string[] = [];
  const button = (name: string) => screen.queryByRole('button', { name, hidden: true });
  const dialog = () => document.querySelector('[role=dialog]');
  const field = (label: string) => screen.queryByLabelText<HTMLInputElement>(label);
  for (const s of steps) {
    step += 1;
    await act(async () => {
      const target =
        s.kind === 'open-change' && !dialog()
          ? button(c.changePassword.action)
          : s.kind === 'open-delete' && !dialog()
            ? button(c.deleteAccount.action)
            : s.kind === 'continue'
              ? button(c.deleteAccount.continue)
              : s.kind === 'submit-click'
                ? document.querySelector('button[type=submit]')
                : s.kind === 'cancel'
                  ? button(c.cancel)
                  : null;
      if (target) fireEvent.click(target);
      const which = s.arg === 'new' || s.kind === 'type-new' ? field(c.newPassword) : field(c.currentPassword);
      if (s.kind.startsWith('type') && which) fireEvent.change(which, { target: { value: s.arg } });
      if (s.kind === 'blur' && which) fireEvent.blur(which);
      if (s.kind === 'focus' && which) which.focus();
      if (s.kind === 'submit-form') {
        const form = document.querySelector('form');
        if (form) fireEvent.submit(form);
      }
      if (s.kind === 'escape') fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
      if (s.kind === 'ok') waiting.shift()?.ok();
      if (s.kind === 'fail')
        waiting
          .shift()
          ?.fail(
            s.arg === 'offline'
              ? new Error('offline')
              : TRPCClientError.from({ error: { message: 'x', code: -32_000, data: { code: s.arg } } } as any),
          );
    });
    trace.push(`== ${step} ${s.kind} ${s.arg?.slice(0, 20) ?? ''} (t+0)\n${snapshot()}`);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    const after = snapshot();
    trace.push(`== ${step} ${s.kind} (t+400)\n${after}\nlog: ${log.join(' / ')}`);
    if (tally) {
      if (after.includes(c.changePassword.newTooShort({ min: 8 }))) count('화면: 짧음');
      if (after.includes(c.changePassword.newTooLong({ max: 128 }))) count('화면: 긺');
      if (after.includes(c.changePassword.currentRequired)) count('화면: 현재 비밀번호 필요');
      if (after.includes(c.deleteAccount.passwordRequired)) count('화면: 삭제 비밀번호 필요');
      if (after.includes('role=alert')) count('화면: 서버 오류');
      if (after.includes('data-loading=true')) count('화면: 보내는 중');
      if (after.includes('data-loading=true') && (s.kind === 'escape' || s.kind === 'cancel')) count('보내는 중에 닫기 시도');
      if (document.querySelector('form')) count('화면: 폼 열림');
    }
    if (!env.CMP_AFTER_LEAVE && log.some((line) => line.endsWith('navigate'))) break;
  }
  cleanup();
  document.body.innerHTML = '';
  return trace;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date', 'performance'] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('옛 시트와 새 시트가 같은 사건에서 같은 화면과 같은 요청을 낸다', async () => {
  const different: string[] = [];
  let screens = 0;
  for (let seed = SEED; seed < SEED + COUNT; seed += 1) {
    const steps = plan(seed);
    const a = await run(old as typeof next, steps, true);
    const b = await run(next, steps, false);
    screens += a.length;
    const at = a.findIndex((x, i) => x !== b[i]);
    if (at >= 0) {
      const [x, y] = [a[at]!.split('\n'), b[at]!.split('\n')];
      const line = x.findIndex((l, i) => l !== y[i]);
      different.push(`seed ${seed} ${x[0]}\n  old ${x[line]?.slice(0, 400)}\n  new ${y[line]?.slice(0, 400)}\n  ${steps.slice(0, Math.floor(at / 2) + 1).map((s) => `${s.kind}:${s.arg?.slice(0, 12) ?? ''}`).join(' > ')}`);
    }
  }
  console.log(`COMPARE seeds ${SEED}..${SEED + COUNT - 1} screens ${screens} different ${different.length}\n${JSON.stringify(seen)}\n${different.slice(0, 4).join('\n')}`);
  expect(different.length).toBe(0);
}, 170_000);
