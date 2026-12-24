// @vitest-environment jsdom
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type Project, type Task, type TaskScope, TRPC_ENDPOINT, type User } from '@tooday/shared';
import type { StrictMode } from 'react';
import { appendFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { project, task } from '@/entities/task/offline.fixture';
import { getRouter } from '@/router';
import { getDictionary, resolveLocale } from '@/shared/i18n';

vi.mock('@tanstack/react-devtools', () => ({ TanStackDevtools: () => null }));
vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));

const t = getDictionary(resolveLocale(undefined));
const USER: User = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', email: 'one@example.com', name: '하나' };
const PROJECT: Project = { ...project, id: 'b1d0f7a2-3c4e-4f5a-8b6c-7d8e9f0a1b2c' };
const TASK: Task = { ...task, id: '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b', projectId: PROJECT.id, title: '병원 예약' };
const PROJECT_PATH = `/projects/${PROJECT.id}`;

type Create = { id: string; title: string; gate: ReturnType<typeof Promise.withResolvers<void>> };
const cleanups: (() => Promise<unknown>)[] = [];

const titleInput = () => screen.findByPlaceholderText<HTMLInputElement>(t.taskNew.titlePlaceholder);
const createButton = () => screen.findByRole('button', { name: new RegExp(`^${t.taskNew.create}`) });
const isCreating = async () => (await createButton()).hasAttribute('data-loading');
const todayOpened = () => screen.findByRole('button', { name: t.today.addTask });
const projectOpened = () => screen.findByText(TASK.title);
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

afterEach(async () => {
  cleanup();
  for (const clean of cleanups.splice(0)) await clean();
  vi.unstubAllGlobals();
});

function createBff() {
  const creates: Create[] = [];
  const held = new Map<TaskScope['kind'], Promise<void>>();
  const answer = async (url: URL, init?: RequestInit): Promise<object> => {
    switch (url.pathname.replace(`${TRPC_ENDPOINT}/`, '')) {
      case 'auth.getCurrentUser':
        return { user: USER };
      case 'task.snapshot': {
        const { kind }: TaskScope = JSON.parse(url.searchParams.get('input') ?? '');
        await held.get(kind);
        return { tasks: kind === 'project' ? [TASK] : [], projects: [PROJECT], cursor: 1 };
      }
      case 'task.changes':
        return { tasks: [], projects: [], cursor: 1, hasMore: false };
      case 'task.projects':
        return { projects: [] };
      case 'task.create': {
        const content: Pick<Task, 'id' | 'title'> = JSON.parse(String(init?.body));
        const gate = Promise.withResolvers<void>();
        creates.push({ id: content.id, title: content.title, gate });
        await gate.promise;
        return { task: { ...task, ...content } };
      }
      default:
        throw new Error(`쓰지 않는 요청: ${url.pathname}`);
    }
  };
  return {
    creates,
    fetchFromBff: async (input: RequestInfo | URL, init?: RequestInit) =>
      Response.json({ result: { data: await answer(new URL(String(input)), init) } }),
    hold: (kind: TaskScope['kind']) => {
      const gate = Promise.withResolvers<void>();
      held.set(kind, gate.promise);
      return (fail = false) => { held.delete(kind); fail ? gate.reject(new Error('조회 실패')) : gate.resolve(); };
    },
  };
}

async function openNewTask({ wrapper }: { wrapper?: typeof StrictMode } = {}) {
  const { creates, fetchFromBff, hold } = createBff();
  vi.stubGlobal('fetch', vi.fn(fetchFromBff));
  vi.stubGlobal(
    'EventSource',
    class extends EventTarget {
      close() {}
    },
  );
  const router = getRouter();
  const { auth, taskCacheSession } = router.options.context;
  cleanups.push(() => Promise.all([taskCacheSession.clear(), auth.dispose()]));
  router.update({
    ...router.options,
    history: createMemoryHistory({ initialEntries: [PROJECT_PATH, '/tasks/new'], initialIndex: 1 }),
  });
  render(<RouterProvider router={router} />, { container: document, wrapper });
  await titleInput();
  return {
    router, hold,
    creates,
    path: () => router.state.location.pathname,
    titles: () => creates.map(({ title }) => title),
    back: () => act(() => router.history.back()),
    forward: () => act(() => router.history.forward()),
    changeSearch: () => act(() => router.history.push('/tasks/new?from=project')),
    async create(title: string) {
      const before = creates.length;
      fireEvent.change(await titleInput(), { target: { value: title } });
      fireEvent.click(await createButton());
      await waitFor(() => expect(creates).toHaveLength(before + 1));
    },
    async pressAgain() {
      fireEvent.click(await createButton());
      await settle();
    },
    async answer(index = 0) {
      await act(async () => creates[index]?.gate.resolve());
      await settle();
    },
  };
}


const rng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const out = (l: string) => appendFileSync(process.env.OUT ?? '/tmp/o', `## ${l}\n`);
const btn = () => [...document.querySelectorAll('form button[type=submit]')].at(-1) as HTMLButtonElement | undefined;
const input = () => document.querySelector<HTMLInputElement>(`input[placeholder="${t.taskNew.titlePlaceholder}"]`);
it('무작위', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {});
  const from = Number(process.env.FROM ?? 1), budget = Number(process.env.BUDGET ?? 60) * 1000, t0 = performance.now();
  const bad: Record<string, number> = {}, first: Record<string, string> = {}; let n = 0, moved = 0, made = 0;
  for (; performance.now() - t0 < budget; n++) {
    const seed = from + n, r = rng(seed), pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)] as T;
    const app = await openNewTask(); const { router, creates } = app; const gates: ((fail?: boolean) => void)[] = []; const said: string[] = [];
    let lastUser = '/tasks/new', typed = 0, pressedAfterNav = false; let dup = 0; let known = '';
    const status = creates.map(() => ''); const done = new Map<string, string>();
    const settled = (i: number, how: 'ok' | 'no') => { const c = creates[i]; if (!c || done.has(c.id + i)) return; done.set(c.id + i, how); how === 'ok' ? c.gate.resolve() : c.gate.reject(Object.assign(new Error('x'), {})); };
    void status; void typed; void pressedAfterNav; void known;
    const ops: Record<string, () => void> = {
      쓰기: () => { const x = input(); if (x) fireEvent.change(x, { target: { value: `t${++typed}` } }); },
      누름: () => { const b = btn(); if (b) fireEvent.click(b); },
      뒤로: () => { router.history.back(); lastUser = router.history.location.pathname; },
      앞으로: () => { router.history.forward(); lastUser = router.history.location.pathname; },
      오늘로: () => { void router.navigate({ to: '/today' }); lastUser = '/today'; },
      설정으로: () => { void router.navigate({ to: '/settings' }); lastUser = '/settings'; },
      새업무로: () => { void router.navigate({ to: '/tasks/new' }); lastUser = '/tasks/new'; },
      검색바꿈: () => { if (router.state.location.pathname === '/tasks/new') router.history.push(`/tasks/new?x=${n}${Math.floor(r() * 99)}`); },
      무효화: () => void router.invalidate(),
      답: () => settled(creates.length - 1, 'ok'), 첫답: () => settled(0, 'ok'), 실패: () => settled(creates.length - 1, 'no'),
      붙잡기: () => void gates.push(app.hold(pick(['project', 'range', 'projects'] as const))), 놓기: () => gates.shift()?.(), 조회실패: () => gates.shift()?.(true),
    };
    if (r() < 0.8) { ops['쓰기']!(); ops['누름']!(); said.push('쓰기 누름'); await settle(); }
    const names = Object.keys(ops); const steps = 3 + Math.floor(r() * 7);
    for (let i = 0; i < steps; i++) {
      const name = r() < 0.5 ? pick(['뒤로', '앞으로', '답', '누름', '붙잡기', '놓기', '조회실패']) : pick(names); const gap = pick([0, 0, 1, 2, 3, 4]); said.push(`${name}/${gap}`);
      if (gap === 0) act(() => ops[name]!()); else if (gap === 1) { ops[name]!(); await Promise.resolve(); } else if (gap === 2) { ops[name]!(); await new Promise((ok) => setTimeout(ok, 0)); } else { act(() => ops[name]!()); await act(() => new Promise((ok) => setTimeout(ok, gap === 3 ? 5 : 25))); }
    }
    for (const g of gates.splice(0)) g(); for (let k = 0; k < 4; k++) { creates.forEach((_, i) => settled(i, 'ok')); await act(() => new Promise((ok) => setTimeout(ok, k === 0 ? 30 : 15))); }
    if ([...done.values()].includes('no')) await act(() => new Promise((ok) => setTimeout(ok, 30)));
    const end = router.state.location.pathname, b = btn(); const hit = (k: string) => { bad[k] = (bad[k] ?? 0) + 1; first[k] ??= `${seed}: ${said.join(' ')} → ${end}`; };
    made += creates.length; if (lastUser !== '/tasks/new') { moved++; if (router.state.location.pathname !== lastUser) hit('떠난 곳에 없음'); }
    if (router.state.isLoading) hit('라우터가 계속 읽음'); if (b?.hasAttribute('data-loading')) { for (let k = 0; k < 60 && btn()?.hasAttribute('data-loading'); k++) { creates.forEach((_, i) => settled(i, 'ok')); await act(() => new Promise((ok) => setTimeout(ok, 50))); } if (btn()?.hasAttribute('data-loading')) hit('버튼이 계속 돎'); }
    const okTitles = creates.filter((c, i) => done.get(c.id + i) === 'ok').map((c) => c.title); dup = okTitles.length - new Set(okTitles).size; if (dup) hit('같은 글을 둘 만듦');
    cleanup(); for (const clean of cleanups.splice(0)) await clean(); document.body?.replaceChildren?.();
  }
  out(`순서 ${n}, 떠난 순서 ${moved}, 만들기 ${made} | ${JSON.stringify(bad)}`); for (const [k, v] of Object.entries(first)) out(`  ${k}: ${v}`);
}, 200_000);
