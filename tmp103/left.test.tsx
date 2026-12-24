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
const TASK: Task = { ...task, id: '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b', projectId: PROJECT.id };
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

async function openAt(entries: string[], ready: () => Promise<unknown>) {
  const server = createServer();
  const unused = () => Promise.reject(new Error('쓰지 않는 요청'));
  const taskCacheSession = createTaskCacheSession(() => server.transport, false);
  const auth = createAuthServerCache({
    getCurrentUser: async () => ({ user: USER }),
    login: unused,
    signup: unused,
    logout: unused,
    changePassword: unused,
    logoutAll: unused,
    deleteAccount: unused,
    clearUserData: () => taskCacheSession.clear(),
    accountChanged: () => {},
  });
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: entries, initialIndex: 1 }),
    context: { taskCacheSession, auth, endSession: () => auth.clear() },
  });
  cleanups.push(() => Promise.all([taskCacheSession.clear(), auth.dispose()]));
  render(<RouterProvider router={router} />, { container: document });
  await ready();
  return {
    ...server,
    router,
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
describe('막 열린 상세', () => {
  for (const from of ['프로젝트에서', '다른 업무에서']) for (let n = 0; n < 5; n++) it(`${from} ${n}`, async () => {
    const start = from === '프로젝트에서' ? project_ : `/tasks/${OTHER.id}`;
    const ready = () => (from === '프로젝트에서' ? screen.findByText(OTHER.title) : screen.findByDisplayValue(OTHER.title));
    const { answers, answerDelete, router, path } = await openAt([start, start], ready);
    let pressed = '';
    const w = new MutationObserver(() => {
      const shown = [...document.querySelectorAll('input')].some((x) => x.value === TASK.title); const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.includes(t.taskDetail.delete));
      if (!pressed && shown && b) { pressed = `보이던 주소 ${name(router.state.resolvedLocation?.pathname ?? '없음')}${router.state.resolvedLocation?.pathname === router.state.location.pathname ? '(맞음)' : '(앞 화면)'}`; b.click(); }
    });
    w.observe(document, { childList: true, subtree: true, attributes: true });
    await act(() => router.navigate({ to: '/tasks/$taskId', params: { taskId: TASK.id } }));
    await waitFor(() => expect(answers).toHaveLength(1)); w.disconnect();
    await answerDelete(); await act(() => new Promise((r) => setTimeout(r, 300)));
    out(`${from}, 뜨자마자 지우기: ${pressed}, 끝 ${name(path())}, 버튼 ${document.querySelector('[data-loading]') ? '계속 돎' : '없음'}`);
  });
});
