// @vitest-environment jsdom
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Project, Task, TaskScope, User } from '@tooday/shared';
import { appendFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuthServerCache } from '@/entities/auth/server-cache';
import { createTaskCacheSession } from '@/entities/task/cache-session';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { matchesScope } from '@/entities/task/scope';
import { routeTree } from '@/routeTree.gen';
import { getDictionary, resolveLocale } from '@/shared/i18n';

vi.mock('@tanstack/react-devtools', () => ({ TanStackDevtools: () => null }));
vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));

const t = getDictionary(resolveLocale(undefined));
const USER: User = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', email: 'one@example.com', name: '하나' };
const PROJECT: Project = { ...project, id: 'b1d0f7a2-3c4e-4f5a-8b6c-7d8e9f0a1b2c' };
const NOW = new Date(); const DAY = `${NOW.getFullYear()}-${String(NOW.getMonth() + 1).padStart(2, '0')}-${String(NOW.getDate()).padStart(2, '0')}`;
const TASK: Task = { ...task, id: '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b', projectId: PROJECT.id, title: '병원 예약', date: DAY };
const OTHER: Task = { ...TASK, id: '9a1b2c3d-4e5f-4a7b-8c1d-2e3f4a5b6c7d', title: '다른 업무' };

type Gate = ReturnType<typeof Promise.withResolvers<void>>;
const cleanups: (() => Promise<unknown>)[] = [];
let notFoundSeen: boolean;
let watcher: MutationObserver;

const findDeleteButton = () => screen.findByRole('button', { name: new RegExp(t.taskDetail.delete) });
const isDeleting = async () => (await findDeleteButton()).hasAttribute('data-loading');
const pressDelete = async () => fireEvent.click(await findDeleteButton());
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

function createServer() {
  const answers: Gate[] = [];
  const held = new Map<TaskScope['kind'], Gate>();
  let removed = false;
  const { transport } = createOnlineOnlyTransport();
  transport.snapshot = async (scope) => {
    await held.get(scope.kind)?.promise;
    const alive = removed ? [OTHER] : [TASK, OTHER];
    return { tasks: alive.filter((row) => matchesScope(row, scope)), projects: [PROJECT], cursor: removed ? 2 : 1 };
  };
  transport.changes = async () => ({
    tasks: removed ? [{ ...TASK, version: 2, syncSeq: 2, deleted: true }] : [],
    projects: [],
    cursor: removed ? 2 : 1,
    hasMore: false,
  });
  const creates: Gate[] = [];
  transport.create = async (input) => { const g = Promise.withResolvers<void>(); creates.push(g); await g.promise; return { task: { ...TASK, ...input, version: 1 } }; };
  transport.remove = async (id) => {
    const answer = Promise.withResolvers<void>();
    answers.push(answer);
    await answer.promise;
    return { id };
  };
  return {
    transport,
    creates,
    answers,
    hold(kind: TaskScope['kind']) {
      const gate = Promise.withResolvers<void>();
      held.set(kind, gate);
      return gate.resolve;
    },
    removeRow: () => {
      removed = true;
    },
  };
}

let routerRef: any;
async function openAt(entries: string[], ready: () => Promise<unknown>, who: User | null = USER) {
  const server = createServer();
  const unused = () => Promise.reject(new Error('쓰지 않는 요청'));
  let user: User | null = who; const leaving: Gate[] = []; const hang = async () => { const g = Promise.withResolvers<void>(); leaving.push(g); await g.promise; user = null; };
  const taskCacheSession = createTaskCacheSession(() => server.transport, false);
  const auth = createAuthServerCache({ signedOut: () => { void routerRef?.navigate({ to: '/login', replace: true }); },
    getCurrentUser: async () => ({ user }),
    login: async () => { const g = Promise.withResolvers<void>(); leaving.push(g); await g.promise; user = USER; return USER; },
    signup: unused,
    logout: hang,
    changePassword: unused,
    logoutAll: hang,
    deleteAccount: hang,
    clearUserData: () => taskCacheSession.clear(),
    accountChanged: () => {},
  });
  const router = routerRef = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: entries, initialIndex: 1 }),
    context: { taskCacheSession, auth, endSession: () => auth.clear() },
  });
  cleanups.push(() => Promise.all([taskCacheSession.clear(), auth.dispose()]));
  render(<RouterProvider router={router} />, { container: document });
  await ready();
  return {
    ...server,
    router, leaving, auth, taskCacheSession,
    path: () => router.state.location.pathname,
    answerDelete: async () => {
      await act(async () => server.answers[0]?.resolve());
      await waitFor(() => expect(taskCacheSession.get(USER.id).tasks.has(TASK.id)).toBe(false));
      await settle();
    },
    rowGone: () =>
      act(async () => {
        server.removeRow();
        await taskCacheSession.get(USER.id).pull();
      }),
  };
}

beforeEach(() => {
  notFoundSeen = false;
  watcher = new MutationObserver(() => {
    notFoundSeen ||= document.body?.textContent?.includes(t.taskDetail.notFound) ?? false;
  });
  watcher.observe(document, { childList: true, subtree: true, characterData: true });
});

afterEach(async () => {
  watcher.disconnect();
  cleanup();
  for (const clean of cleanups.splice(0)) await clean();
});


const out = (l: string) => appendFileSync(process.env.OUT ?? '/tmp/o', `## ${l}\n`);
const project_ = `/projects/${PROJECT.id}`;
const name = (p: string) => (p === '/today' ? '오늘' : p === project_ ? '돌아간 프로젝트' : p.startsWith('/tasks/new') ? '새 업무' : '상세');

const said = () => (document.body?.textContent ?? '').replace(/window\.__TOODAY[^;]*;/, '').slice(0, 160);
const S = t.settings;
const flows = [
  ['로그아웃', S.logout.action, null, S.logout.confirm],
  ['모든 기기 로그아웃', S.security.logoutAll.action, null, S.security.logoutAll.confirm],
  ['계정 삭제', S.security.deleteAccount.action, S.security.deleteAccount.continue, S.security.deleteAccount.confirm],
] as const;
describe('나가기를 누르고 답 전에 떠남', () => {
  for (const [label, action, next, confirm] of flows) for (const back of [false, true]) for (const start of ['/today', project_]) it(`${label} ${back} ${start}`, async () => {
    const errors: string[] = []; const e = vi.spyOn(console, 'error').mockImplementation((...x) => { errors.push(String(x[0]).slice(0, 120)); });
    const { leaving, router, path, auth, taskCacheSession } = await openAt([start, '/settings'], () => screen.findByRole('button', { name: S.logout.action }));
    fireEvent.click(await screen.findByRole('button', { name: action })); await settle();
    if (next) { fireEvent.click(await screen.findByRole('button', { name: next })); await settle(); for (const x of document.querySelectorAll('input[type=password]')) fireEvent.change(x, { target: { value: 'password1' } }); }
    const all = await screen.findAllByRole('button', { name: confirm }); fireEvent.click(all.at(-1) as HTMLElement);
    await waitFor(() => expect(leaving).toHaveLength(1));
    if (back) { act(() => router.history.back()); await act(() => new Promise((r) => setTimeout(r, 300))); }
    const before = path(); const seen = said();
    await act(async () => leaving[0]?.resolve()); await act(() => new Promise((r) => setTimeout(r, 600)));
    out(`${label} | ${back ? '뒤로 감' : '그대로'} | 답 전 ${before} | 끝 ${path()} | 사용자 ${(await auth.resolveUser())?.id ?? '없음'} | 업무 캐시 ${taskCacheSession.userId ?? '없음'}\n   앞: ${seen}\n   뒤: ${said()}\n   오류 ${errors.slice(0, 2).join(' / ')}`);
    if (back) { const add = document.querySelector(`[aria-label="${t.today.addTask}"]`) ?? document.querySelector(`[aria-label="${t.projectDetail.addTask}"]`); if (add) { fireEvent.click(add); await act(() => new Promise((r) => setTimeout(r, 400))); out(`   그 화면에서 + 누름: ${path()} | ${said().slice(0, 80)}`); } }
    e.mockRestore();
  });
  it('로그인을 누르고 가입 화면으로 감', async () => {
    const { leaving, router, path } = await openAt(['/signup', '/login'], () => screen.findByRole('button', { name: t.auth.login.submit }), null);
    for (const [n, v] of [['email', 'a@b.co'], ['password', 'password1']]) fireEvent.change(document.querySelector(`input[name=${n}]`) as Element, { target: { value: v } });
    fireEvent.click(await screen.findByRole('button', { name: t.auth.login.submit })); await waitFor(() => expect(leaving).toHaveLength(1));
    act(() => router.history.back()); await act(() => new Promise((r) => setTimeout(r, 200))); const before = path();
    await act(async () => leaving[0]?.resolve()); await act(() => new Promise((r) => setTimeout(r, 500)));
    out(`로그인 | 답 전 ${before} | 끝 ${path()}`);
  });
  for (const opened of [true, false]) it(`새 업무 ${opened}`, async () => {
    const field = () => screen.findByPlaceholderText(t.taskNew.titlePlaceholder);
    const { creates, router, hold, path } = await openAt([project_, '/tasks/new'], field);
    const openProject = opened ? () => {} : hold('project');
    fireEvent.change(await field(), { target: { value: '우유' } }); fireEvent.click(await screen.findByRole('button', { name: t.taskNew.create }));
    await waitFor(() => expect(creates).toHaveLength(1));
    act(() => router.history.back()); if (opened) expect(await screen.findByText(OTHER.title)).toBeTruthy(); await settle(); const before = name(path());
    await act(async () => creates[0]?.resolve()); await settle(); openProject(); await act(() => new Promise((r) => setTimeout(r, 300)));
    out(`새 업무를 만들고 뒤로 간 화면이 ${opened ? '다 열린 뒤' : '열리는 사이'} 답: 답 전 ${before}, 끝 ${name(path())}`);
  });
});
