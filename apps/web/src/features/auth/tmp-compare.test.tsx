// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TRPCClientError } from '@trpc/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthServerCacheProvider } from '@/entities/auth/context';
import { createAuthServerCache } from '@/entities/auth/server-cache';
import * as fixed from '@/features/auth/settings-security';
import * as prev from '@/features/auth/tmp-prev-security';
import { SettingsStoreProvider } from '@/features/auth/settings-store';
import * as old from '@/features/auth/tmp-old-security';
import { getDictionary, I18nProvider } from '@/shared/i18n';

const t = getDictionary('ko');
const c = t.settings.security;
const env = (globalThis as any).process.env;
const next = env.CMP_TARGET === 'prev' ? (prev as unknown as typeof fixed) : env.CMP_TARGET === 'old' ? (old as unknown as typeof fixed) : fixed;
const SEED = Number(env.CMP_SEED ?? 0);
const COUNT = Number(env.CMP_COUNT ?? 40);
const STEPS = Number(env.CMP_STEPS ?? 14);

type Step = { kind: string; arg?: string; quick?: boolean };
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};
const currents = ['', ' ', 'x', 'old-value', 'a'.repeat(1024)];
const nexts = ['', 'short', '1234567', '12345678', '  padded ', 'b'.repeat(128), 'b'.repeat(129), 'new-value', 'new-value'];
function choose(r: () => number, waiting: number): Step {
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)] as T;
  const weigh = (options: [string, number][]) => {
    let at = r() * options.reduce((sum, [, w]) => sum + w, 0);
    return (options.find(([, w]) => (at -= w) < 0) ?? options[0]!)[0];
  };
  const hasForm = document.querySelector('form') !== null;
  const hasNew = document.querySelector('input[name=new-password]') !== null;
  const kind = !document.querySelector('[role=dialog]')
    ? weigh([['open-change', 3], ['open-delete', 2]])
    : !hasForm
      ? weigh([['continue', 6], ['cancel', 1], ['escape', 1]])
      : weigh([
          ['type-current', 4],
          ['type-new', hasNew ? 5 : 0],
          ['blur', 1],
          ['focus', 1],
          ['submit-click', 7],
          ['submit-form', 0],
          ['cancel', 1.2],
          ['escape', 1.2],
          ['ok', waiting ? 3 : 0],
          ['fail', waiting ? 7 : 0],
        ]);
  if (kind === 'type-current') return { kind, arg: pick(currents) };
  if (kind === 'type-new') return { kind, arg: pick(nexts) };
  if (kind === 'fail') return { kind, arg: pick(['FORBIDDEN', 'TOO_MANY_REQUESTS', 'UNPROCESSABLE_CONTENT', 'offline']) };
  if (kind === 'blur' || kind === 'focus') return { kind, arg: pick(hasNew ? ['current', 'new'] : ['current']) };
  return { kind };
}

const realSetTimeout = globalThis.setTimeout;
const realTick = () => new Promise<void>((resolve) => realSetTimeout(resolve, 2));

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

async function run(sheets: typeof next, given: Step[] | (() => number), tally: boolean) {
  const steps: Step[] = [];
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
  const early: string[] = [];
  let submitted = false;
  const button = (name: string) => screen.queryByRole('button', { name, hidden: true });
  const dialog = () => document.querySelector('[role=dialog]');
  const field = (label: string) => screen.queryByLabelText<HTMLInputElement>(label);
  const total = typeof given === 'function' ? STEPS : given.length;
  while (steps.length < total) {
    const s = typeof given === 'function' ? { ...choose(given, waiting.length), quick: given() < 0.35 } : (given[steps.length] as Step);
    if (['cancel', 'escape', 'ok', 'fail'].includes(s.kind)) s.quick = false;
    const resubmit = submitted && s.kind === 'submit-click';
    if (resubmit && !env.CMP_RESUBMIT_QUICK && typeof given === 'function') s.quick = false;
    submitted = s.kind === 'submit-click' ? true : ['open-change', 'open-delete'].includes(s.kind) ? false : submitted;
    steps.push(s);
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
      await realTick();
    });
    early.push(snapshot());
    if (s.quick && steps.length < total) continue;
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
  return { trace, steps, early };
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
  const requests: string[] = [];
  const lines: Record<string, number> = {};
  const earlyKinds: Record<string, number> = {};
  const kinds: Record<string, number> = {};
  let screens = 0;
  let earlyScreens = 0;
  let lateLoading = 0;
  for (let seed = SEED; seed < SEED + COUNT; seed += 1) {
    const { trace: a, steps, early: ea } = await run(old as typeof next, rng(seed * 7919 + 13), true);
    const { trace: b, early: eb } = await run(next, steps, false);
    screens += a.length;
    lateLoading += ea.filter((x, i) => x !== eb[i]).length;
    earlyScreens += ea.length;
    ea.forEach((x, i) => {
      const y = eb[i] ?? '';
      if (x === y) return;
      const show = (z: string) => (z.includes('data-loading') ? 'loading' : z.includes('role=alert') ? 'alert' : 'idle');
      const key = `${steps[i]?.kind}: old ${show(x)} / new ${show(y)}`;
      const [xs, ys] = [x.split('\n'), y.split('\n')];
      const brief = (z: string) => z.replace(/class=[\w ]+/g, '').slice(0, 90);
      const only = `${key} || old only: ${xs.filter((l) => !ys.includes(l)).map(brief).join(' ;; ').slice(0, 260)} || new only: ${ys.filter((l) => !xs.includes(l)).map(brief).join(' ;; ').slice(0, 260)}`;
      lines[only] = (lines[only] ?? 0) + 1;
      earlyKinds[key] = (earlyKinds[key] ?? 0) + 1;
    });
    const at = a.findIndex((x, i) => x !== b[i]);
    if (at >= 0) {
      const [x, y] = [a[at]!.split('\n'), (b[at] ?? '').split('\n')];
      const kind = `${steps[Number(x[0]!.split(' ')[1])]!.kind} | ${x.at(-1) === y.at(-1) ? 'same requests' : 'requests differ'}`;
      kinds[kind] = (kinds[kind] ?? 0) + 1;
      const line = x.findIndex((l, i) => l !== y[i]);
      if (x.at(-1) !== y.at(-1)) requests.push(`old ${x.at(-1)}\n  new ${y.at(-1)}\n  ${steps.slice(0, Number(x[0]!.split(' ')[1]) + 1).map((s) => `${s.kind}${s.quick ? '!' : ''}`).join(' > ')}`);
      different.push(`seed ${seed} ${x[0]}\n  old ${x[line]?.slice(0, 400)}\n  new ${y[line]?.slice(0, 400)}\n  ${steps.map((s) => `${s.kind}:${s.arg?.slice(0, 12) ?? ''}${s.quick ? '!' : ''}`).join(' > ')}`);
    }
  }
  console.log(`COMPARE ${env.CMP_TARGET ?? 'fixed'} seeds ${SEED}..${SEED + COUNT - 1} screens ${screens} different ${different.length} | before timers: ${earlyScreens} screens, ${lateLoading} differ\n${JSON.stringify(seen)}\nEARLY ${JSON.stringify(earlyKinds)}\nLINES\n${Object.entries(lines).sort((m, n) => n[1] - m[1]).slice(0, 14).map(([k, v]) => `${v} ${k}`).join('\n')}\nKINDS ${JSON.stringify(kinds)}\n${requests.slice(0, 5).join('\n')}\n${different.slice(0, 6).map((d) => d.replace(/class=[\w ]+/g, '')).join('\n')}`);
  if (!env.CMP_AFTER_LEAVE && !env.CMP_RESUBMIT_QUICK) expect(different.length).toBe(0);
}, 170_000);

it('요청은 누른 그 태스크 안에서 나간다', async () => {
  for (const [name, sheets] of [['old', old], ['new', next]] as const) {
    let called = false;
    const cache = createAuthServerCache({ changePassword: async () => void (called = true) } as any);
    render(
      <I18nProvider value={{ locale: 'ko', dictionary: t }}>
        <AuthServerCacheProvider cache={cache}>
          <SettingsStoreProvider>
            <next.SecuritySection />
            <sheets.ChangePasswordSheet onDone={() => {}} />
          </SettingsStoreProvider>
        </AuthServerCacheProvider>
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: c.changePassword.action }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    fireEvent.change(screen.getByLabelText(c.currentPassword), { target: { value: 'old-value' } });
    fireEvent.change(screen.getByLabelText(c.newPassword), { target: { value: 'new-value' } });
    let macrotask = false;
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      macrotask = true;
    };
    channel.port2.postMessage(0);
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    let ticks = 0;
    while (!called && ticks < 1000) {
      await Promise.resolve();
      ticks += 1;
    }
    console.log(`TICKS ${name} called=${called} microtasks=${ticks} macrotaskRan=${macrotask}`);
    expect([called, macrotask]).toEqual([true, false]);
    channel.port1.close();
    cleanup();
    document.body.innerHTML = '';
  }
});
