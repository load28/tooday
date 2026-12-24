// @vitest-environment jsdom
import { appendFileSync } from 'node:fs';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { type Project, type Task, type TaskScope, TRPC_ENDPOINT, type User } from '@tooday/shared';
import { StrictMode } from 'react';
import { expect, it, vi } from 'vitest';
import { project, task } from '@/entities/task/offline.fixture';
import { getRouter } from '@/router';
import { getDictionary, resolveLocale } from '@/shared/i18n';

vi.mock('@tanstack/react-devtools', () => ({ TanStackDevtools: () => null }));
vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));
vi.mock('@/app/idempotent-retry', async (original) => {
  const real = await original<typeof import('@/app/idempotent-retry')>();
  return { ...real, retryIdempotent: (op: () => Promise<unknown>, o: object) => real.retryIdempotent(op, { ...o, baseDelayMs: 1 }) };
});
const t = getDictionary(resolveLocale(undefined));
const USER: User = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', email: 'one@example.com', name: '하나' };
const P: Project = { ...project, id: 'b1d0f7a2-3c4e-4f5a-8b6c-7d8e9f0a1b2c' };
const T0: Task = { ...task, id: '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b', projectId: P.id, title: '병원 예약' };
const OUT = process.env.OUT ?? '/tmp/fz';
const say = (x: string) => appendFileSync(OUT, `${x}\n`);

type Gate = { go: (how: 'ok' | 'lost' | '500') => void };
type Req = Gate & { id: string; title: string; el: Element | null; at: string; idle: boolean };

async function run(seed: number, trace = false): Promise<string[]> {
  let s = seed >>> 0;
  const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const pick = <X,>(xs: readonly X[]): X => xs[Math.floor(rnd() * xs.length)] as X;
  const bad: string[] = [];
  const steps: string[] = [];
  const creates: Req[] = [], deletes: Gate[] = [], loads: { kind: string; go: (ok: boolean) => void }[] = [];
  let holding = false, deleted = false;
  const saved = new Map<string, Task>();
  let pressed: Element | null = null;
  const gate = () => { const w = Promise.withResolvers<'ok' | 'lost' | '500'>(); return { go: w.resolve, p: w.promise }; };
  const err = (code: number) => Response.json({ error: { message: 'x', code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: code } } }, { status: code });
  const fetchFromBff = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input)); const n = url.pathname.replace(`${TRPC_ENDPOINT}/`, '');
    const ok = (data: object) => Response.json({ result: { data } });
    if (n === 'auth.getCurrentUser') return ok({ user: USER });
    if (n === 'task.snapshot') {
      const scope: TaskScope = JSON.parse(url.searchParams.get('input') ?? '');
      if (holding) { const w = Promise.withResolvers<boolean>(); loads.push({ kind: scope.kind, go: w.resolve }); if (!(await w.promise)) return err(500); }
      const all = [...(deleted ? [] : [T0])];
      return ok({ tasks: scope.kind === 'project' || scope.kind === 'task' ? all : [], projects: [P], cursor: 1 });
    }
    if (n === 'task.changes') return ok({ tasks: [], projects: [], cursor: 1, hasMore: false });
    if (n === 'task.projects') return ok({ projects: [] });
    if (n === 'task.insights') return new Promise<Response>(() => {});
    if (n === 'task.create') {
      const c = JSON.parse(String(init?.body)) as Task; const g = gate();
      creates.push({ id: c.id, title: c.title, el: creates.find((x) => x.id === c.id)?.el ?? pressed, at: '', idle: false, go: g.go });
      const how = await g.p; if (how !== '500') saved.set(c.id, c); if (how === 'lost') throw new TypeError('Failed to fetch'); if (how === '500') return err(500);
      return ok({ task: { ...task, ...c } });
    }
    if (n === 'task.delete') { const g = gate(); deletes.push({ go: g.go }); const how = await g.p; if (how !== '500') deleted = true; if (how === 'lost') throw new TypeError('Failed to fetch'); if (how === '500') return err(500); return ok({ id: T0.id }); }
    throw new Error(`쓰지 않는 요청: ${n}`);
  };
  vi.stubGlobal('fetch', fetchFromBff);
  vi.stubGlobal('EventSource', class extends EventTarget { close() {} });
  const router = getRouter(); const { auth, taskCacheSession } = router.options.context;
  const del = rnd() < 0.3; const start = del ? `/tasks/${T0.id}` : '/tasks/new';
  router.update({ ...router.options, history: createMemoryHistory({ initialEntries: ['/today', `/projects/${P.id}`, start], initialIndex: 2 }) });
  const view = render(<RouterProvider router={router} />, { container: document, wrapper: rnd() < 0.3 ? StrictMode : undefined });
  const wait = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));
  const input = () => document.querySelector<HTMLInputElement>(`input[placeholder="${t.taskNew.titlePlaceholder}"]`);
  const button = () => [...document.querySelectorAll('button')].find((b) => b.textContent?.startsWith(t.taskNew.create) && b.type === 'submit');
  const delButton = () => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(t.taskDetail.delete));
  const path = () => router.state.location.pathname;
  const idle = () => !router.state.isLoading;
  for (let i = 0; i < 200 && !(del ? delButton() : input()); i++) await wait(2);
  const written = new Map<Element, string>(); const succeeded = new Set<Element>();
  let n = 0, delPressed = false, delEl: Element | null = null;
  const look = (where: string) => {
    const el = input(); if (!el) return;
    const want = written.get(el);
    if (want !== undefined && el.value !== want) {
      if (el.value === '' && succeeded.has(el)) { written.set(el, ''); } else bad.push(`글이 바뀜(${where}): "${want}" → "${el.value}"`);
    }
  };
  const ops: Record<string, () => Promise<void> | void> = {
    write: () => { const el = input(); if (!el) return; const v = `글${seed}-${n++}`; fireEvent.change(el, { target: { value: v } }); written.set(el, v); },
    press: () => { const el = input(); const b = button(); if (!el || !b) return; pressed = el; act(() => { fireEvent.click(b); }); },
    del: () => { const b = delButton(); if (!b) return; delPressed = true; delEl = b; act(() => { fireEvent.click(b); }); },
    back: () => act(() => router.history.back()), forward: () => act(() => router.history.forward()),
    today: () => { void act(() => { void router.navigate({ to: '/today' }); }); }, settings: () => { act(() => { void router.navigate({ to: '/settings' }); }); },
    project: () => { act(() => { void router.navigate({ to: '/projects/$projectId', params: { projectId: P.id } }); }); },
    new: () => { act(() => { void router.navigate({ to: '/tasks/new' }); }); }, search: () => { act(() => router.history.push(`${path()}?x=${n++}`)); },
    hold: () => { holding = true; }, unhold: () => { holding = false; },
    load: async () => { const l = loads.shift(); await act(async () => l?.go(true)); }, loadFail: async () => { const l = loads.shift(); await act(async () => l?.go(false)); },
    tick: () => wait(0), rest: () => wait(12),
    answer: () => reply('ok'), lose: () => reply('lost'), fail: () => reply('500'),
    answerDel: async () => { await act(async () => deletes.shift()?.go('ok')); }, loseDel: async () => { await act(async () => deletes.shift()?.go('lost')); },
  };
  async function reply(how: 'ok' | 'lost' | '500') {
    const r = creates.find((c) => !(c as { done?: boolean }).done); if (!r) return; (r as { done?: boolean }).done = true;
    const wasIdle = idle(), before = path(), here = r.el?.isConnected ?? false, alone = creates.filter((c) => !(c as { done?: boolean }).done).length === 0;
    if (how === 'ok' && r.el) succeeded.add(r.el);
    await act(async () => r.go(how));
    const settled = (id: string) => saved.has(id) || creates.filter((c) => c.id === id && (c as { done?: boolean }).done).length % 3 === 0;
    if (how !== 'ok' || !wasIdle || !alone || holding || creates.some((c) => !settled(c.id))) return;
    await wait(15);
    if (here && path() !== '/today') bad.push(`남았는데 안 옮김: ${before} → ${path()}`);
    if (!here && path() !== before) bad.push(`끌고 감: ${before} → ${path()}`);
  }
  const names = del
    ? ['del', 'del', 'back', 'forward', 'forward', 'today', 'project', 'hold', 'hold', 'unhold', 'load', 'loadFail', 'tick', 'rest', 'rest', 'answerDel', 'answerDel', 'loseDel', 'search']
    : ['write', 'write', 'press', 'press', 'press', 'back', 'back', 'forward', 'forward', 'today', 'settings', 'project', 'new', 'search', 'hold', 'hold', 'unhold', 'load', 'load', 'loadFail', 'tick', 'rest', 'rest', 'answer', 'answer', 'answer', 'lose', 'fail'];
  const len = 6 + Math.floor(rnd() * 16);
  if (!del) { ops.write?.(); if (rnd() < 0.8) ops.press?.(); } else if (rnd() < 0.8) ops.del?.();
  for (let i = 0; i < len; i++) { const name = pick(names); steps.push(name); await ops[name]?.(); if (rnd() < 0.6) await wait(rnd() < 0.5 ? 0 : 4); if (trace) say(`  ${name} → ${path()} ${idle() ? '' : '여는 중 '}${input()?.value ?? '-'} ${button()?.hasAttribute('data-loading') ? '돎' : ''} 만들기${creates.length}`); look(name); }
  holding = false; const ending = path();
  for (let i = 0; i < 60; i++) { for (const l of loads.splice(0)) l.go(true); await wait(4); if (idle() && !loads.length && i > 3) break; }
  const beforeAnswers = path(); void ending; void beforeAnswers;
  for (let i = 0; i < 40; i++) { await reply('ok'); await act(async () => { for (const d of deletes.splice(0)) d.go('ok'); for (const l of loads.splice(0)) l.go(true); }); await wait(4); if (i > 6 && idle() && !creates.some((c) => !(c as { done?: boolean }).done)) break; }
  await wait(20); look('끝');
  if (!idle()) bad.push('이동이 끝나지 않음');
  if (input() && button()?.hasAttribute('data-loading')) bad.push('만들기 버튼이 끝없이 돎');
  if (delButton()?.hasAttribute('data-loading')) bad.push('지우기 버튼이 끝없이 돎');
  if (del && delPressed && delEl?.isConnected) bad.push('지운 상세에 남음');
  const ids = new Map<string, Set<string>>(); for (const { id, title } of creates) ids.set(title, (ids.get(title) ?? new Set()).add(id));
  for (const [title, set] of ids) if (set.size > 1) bad.push(`같은 글이 업무 ${set.size}개: ${title}`);
  const total = creates.length; view.unmount(); cleanup(); await Promise.all([taskCacheSession.clear(), auth.dispose()]); vi.unstubAllGlobals();
  (run as { creates?: number }).creates = ((run as { creates?: number }).creates ?? 0) + total;
  return bad.length ? [...new Set(bad), `순서 ${del ? '지우기' : '만들기'}: ${steps.join(' ')}`] : [];
}

it('무작위 순서', { timeout: 900_000 }, async () => {
  const from = Number(process.env.FROM ?? 0), budget = Number(process.env.BUDGET ?? 200) * 1000, max = Number(process.env.N ?? 1e9);
  const t0 = performance.now(); let i = 0, wrong = 0; const kinds = new Map<string, number>(); const samples = new Map<string, string>();
  for (; i < max && performance.now() - t0 < budget; i++) {
    const bad = await run(from + i, process.env.TRACE === '1'); if (!bad.length) continue; wrong++;
    const order = bad.at(-1) ?? '';
    for (const b of bad.slice(0, -1)) { const k = b.replace(/글\d+-\d+/g, '글').replace(/:.*/, ''); kinds.set(k, (kinds.get(k) ?? 0) + 1); const old = samples.get(k); if (!old || old.length > `${from + i} ${b} | ${order}`.length) samples.set(k, `${from + i} ${b} | ${order}`); }
  }
  say(`## ${i}개 중 어긋남 ${wrong}, 만들기 요청 ${(run as { creates?: number }).creates}`); for (const [k, v] of kinds) say(`## ${v} ${k} — ${samples.get(k)}`);
  expect(i).toBeGreaterThan(0);
});
