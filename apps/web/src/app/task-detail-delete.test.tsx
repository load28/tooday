// @vitest-environment jsdom
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Project, Task, TaskScope, User } from '@tooday/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuthServerCache } from '@/entities/auth/server-cache';
import { createSessionView } from '@/entities/auth/session-view';
import { createTaskCacheSession } from '@/entities/task/cache-session';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';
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
  let latest = TASK;
  let removed = false;
  const { transport } = createOnlineOnlyTransport();
  transport.snapshot = async (scope) => {
    await held.get(scope.kind)?.promise;
    const alive = removed ? [OTHER] : [latest, OTHER];
    return { tasks: alive.filter((row) => matchesScope(row, scope)), projects: [PROJECT], cursor: latest.version };
  };
  transport.changes = async () => ({
    tasks: latest === TASK ? [] : [{ ...latest, syncSeq: latest.version, deleted: removed }],
    projects: [],
    cursor: latest.version,
    hasMore: false,
  });
  transport.remove = async (id) => {
    const answer = Promise.withResolvers<void>();
    answers.push(answer);
    await answer.promise;
    return { id };
  };
  return {
    transport,
    answers,
    hold(kind: TaskScope['kind']) {
      const gate = Promise.withResolvers<void>();
      held.set(kind, gate);
      return gate.resolve;
    },
    renameRow: (title: string) => {
      latest = { ...latest, title, version: latest.version + 1 };
    },
    removeRow: () => {
      latest = { ...latest, version: latest.version + 1 };
      removed = true;
    },
  };
}

async function openDetail() {
  const server = createServer();
  const unused = () => Promise.reject(new Error('쓰지 않는 요청'));
  const taskCacheSession = createTaskCacheSession(() => server.transport, false);
  taskCacheSession.provideCache(createTaskServerCache);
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
    signedOut: () => {},
  });
  auth.provideView(createSessionView);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [`/projects/${PROJECT.id}`, `/tasks/${TASK.id}`], initialIndex: 1 }),
    context: {
      taskCacheSession,
      auth,
      prefetchSignedInCode: () => {},
      loadSignedInCode: async () => {},
      endSession: () => auth.clear(),
      nativeConnection: Promise.resolve({ kind: 'browser' } as const),
      openAccountScreen: async () => 'not-in-app' as const,
      announceNativeReady: () => {},
      reconnectSession: async () => 'not-in-app' as const,
    },
  });
  cleanups.push(() => Promise.all([taskCacheSession.clear(), auth.dispose()]));
  render(<RouterProvider router={router} />, { container: document });
  await findDeleteButton();
  const changedElsewhere = (change: () => void) =>
    act(async () => {
      change();
      await taskCacheSession.get(USER.id).pull();
    });
  return {
    ...server,
    router,
    path: () => router.state.location.pathname,
    answerDelete: async () => {
      await act(async () => server.answers[0]?.resolve());
      await waitFor(() => expect(taskCacheSession.get(USER.id).tasks.has(TASK.id)).toBe(false));
      await settle();
    },
    rowGone: () => changedElsewhere(server.removeRow),
    rowRenamed: (title: string) => changedElsewhere(() => server.renameRow(title)),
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

describe('상세에서 업무 지우기 (T315)', () => {
  it.each([
    { name: '답이 먼저 오면', goneFirst: false },
    { name: '지워진 것이 동기화로 먼저 오면', goneFirst: true },
  ])('$name: 찾을 수 없다는 화면을 거치지 않고 오늘로 간다', async ({ goneFirst }) => {
    const { answers, answerDelete, rowGone, hold, path } = await openDetail();
    const openToday = hold('range');
    await pressDelete();
    await waitFor(() => expect(answers).toHaveLength(1));
    if (goneFirst) await rowGone();
    await settle();
    expect(await isDeleting()).toBe(true);
    expect(path()).toBe(`/tasks/${TASK.id}`);

    await answerDelete();
    expect(await isDeleting()).toBe(true);

    openToday();
    expect(await screen.findByRole('button', { name: t.today.addTask })).toBeTruthy();
    expect(path()).toBe('/today');
    expect(notFoundSeen).toBe(false);
  });

  it('지운 뒤 뒤로 가면 상세를 열기 전 화면이다', async () => {
    const { answers, answerDelete, router, path } = await openDetail();
    await pressDelete();
    await waitFor(() => expect(answers).toHaveLength(1));
    await answerDelete();
    await waitFor(() => expect(path()).toBe('/today'));
    act(() => router.history.back());
    expect(await screen.findByText(OTHER.title)).toBeTruthy();
    expect(path()).toBe(`/projects/${PROJECT.id}`);
  });

  it('주소가 /로 끝나도 오늘로 간다', async () => {
    const { answers, answerDelete, router, path } = await openDetail();
    act(() => router.history.back());
    await screen.findByText(OTHER.title);
    act(() => router.history.push(`/tasks/${TASK.id}/`));
    await pressDelete();
    await waitFor(() => expect(answers).toHaveLength(1));
    await answerDelete();
    await waitFor(() => expect(path()).toBe('/today'));
  });

  it('막 열린 상세에서 바로 지워도 오늘로 간다', async () => {
    const { answers, answerDelete, router, path } = await openDetail();
    act(() => router.history.back());
    await screen.findByText(OTHER.title);
    const pressWhenShown = new MutationObserver(() => {
      const button = screen.queryByRole('button', { name: new RegExp(t.taskDetail.delete) });
      if (!button) return;
      pressWhenShown.disconnect();
      expect(router.state.resolvedLocation?.pathname).toBe(`/projects/${PROJECT.id}`);
      fireEvent.click(button);
    });
    pressWhenShown.observe(document, { childList: true, subtree: true });
    act(() => router.history.forward());
    await waitFor(() => expect(answers).toHaveLength(1));
    await answerDelete();
    await waitFor(() => expect(path()).toBe('/today'));
  });

  it('답을 기다리는 동안 다른 기기가 바꾼 제목을 보인다', async () => {
    const { answers, rowRenamed } = await openDetail();
    await pressDelete();
    await waitFor(() => expect(answers).toHaveLength(1));
    await rowRenamed('바뀐 제목');
    expect(await screen.findByDisplayValue('바뀐 제목')).toBeTruthy();
    expect(await isDeleting()).toBe(true);
  });

  it('실패하면 쓰던 제목과 함께 그대로 남아 오류를 보이고, 다시 누르면 오늘로 간다', async () => {
    const { answers, path } = await openDetail();
    fireEvent.change(screen.getByLabelText(t.taskDetail.title), { target: { value: '쓰던 제목' } });
    await pressDelete();
    await waitFor(() => expect(answers).toHaveLength(1));
    await act(async () => answers[0]?.reject(new Error('서버 오류')));
    expect(await screen.findByText(t.common.error.unexpected)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>(t.taskDetail.title).value).toBe('쓰던 제목');
    expect(path()).toBe(`/tasks/${TASK.id}`);

    await pressDelete();
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => answers[1]?.resolve());
    await waitFor(() => expect(path()).toBe('/today'));
    expect(notFoundSeen).toBe(false);
  });

  it('다른 기기가 지우면 찾을 수 없다고 보이고 옮기지 않는다', async () => {
    const { rowGone, path } = await openDetail();
    await rowGone();
    expect(await screen.findByText(t.taskDetail.notFound)).toBeTruthy();
    expect(path()).toBe(`/tasks/${TASK.id}`);
  });

  it.each([
    { name: '실패하기 전에', goneFirst: true },
    { name: '실패한 뒤에', goneFirst: false },
  ])('지우기가 $name 다른 기기가 지웠으면 찾을 수 없다고 보이고 옮기지 않는다', async ({ goneFirst }) => {
    const { answers, rowGone, path } = await openDetail();
    await pressDelete();
    await waitFor(() => expect(answers).toHaveLength(1));
    if (goneFirst) await rowGone();
    await act(async () => answers[0]?.reject(new Error('답을 잃음')));
    if (!goneFirst) await rowGone();
    expect(await screen.findByText(t.taskDetail.notFound)).toBeTruthy();
    expect(path()).toBe(`/tasks/${TASK.id}`);
  });

  it('답을 기다리다 뒤로 가면 돌아간 화면에 머문다', async () => {
    const { answers, answerDelete, router, path } = await openDetail();
    await pressDelete();
    await waitFor(() => expect(answers).toHaveLength(1));
    act(() => router.history.back());
    expect(await screen.findByText(OTHER.title)).toBeTruthy();
    await answerDelete();
    expect(path()).toBe(`/projects/${PROJECT.id}`);
    expect(screen.queryByText(TASK.title)).toBeNull();
  });

  it('뒤로 간 화면을 여는 사이에 답이 와도 그 화면으로 간다', async () => {
    const { answers, answerDelete, router, hold, path } = await openDetail();
    const openProject = hold('project');
    await pressDelete();
    await waitFor(() => expect(answers).toHaveLength(1));
    act(() => router.history.back());
    await settle();
    await answerDelete();
    openProject();
    expect(await screen.findByText(OTHER.title)).toBeTruthy();
    expect(path()).toBe(`/projects/${PROJECT.id}`);
    expect(notFoundSeen).toBe(false);
  });

  it('뒤로 간 화면을 여는 사이에 지우기를 눌러도 그 화면으로 간다', async () => {
    const { answers, answerDelete, rowRenamed, router, hold, path } = await openDetail();
    const openProject = hold('project');
    act(() => router.history.back());
    await settle();
    await rowRenamed('바뀐 제목');
    expect(await screen.findByDisplayValue('바뀐 제목')).toBeTruthy();
    await pressDelete();
    await waitFor(() => expect(answers).toHaveLength(1));
    await answerDelete();
    openProject();
    expect(await screen.findByText(OTHER.title)).toBeTruthy();
    expect(path()).toBe(`/projects/${PROJECT.id}`);
    expect(notFoundSeen).toBe(false);
  });

  it.each([
    { name: '돌아오기 전에', answerFirst: true },
    { name: '돌아온 뒤에', answerFirst: false },
  ])('뒤로 간 화면이 열리기 전에 상세로 돌아오면, 답이 $name 와도 오늘로 간다', async ({ answerFirst }) => {
    const { answers, answerDelete, router, hold, path } = await openDetail();
    hold('project');
    await pressDelete();
    await waitFor(() => expect(answers).toHaveLength(1));
    act(() => router.history.back());
    await settle();
    if (answerFirst) await answerDelete();
    act(() => router.history.forward());
    if (!answerFirst) await answerDelete();
    expect(await screen.findByRole('button', { name: t.today.addTask })).toBeTruthy();
    expect(path()).toBe('/today');
    expect(notFoundSeen).toBe(false);
  });

  it('다른 업무의 상세를 여는 사이에 답이 와도 그 업무로 간다', async () => {
    const { answers, answerDelete, router, hold, path } = await openDetail();
    const openOther = hold('task');
    await pressDelete();
    await waitFor(() => expect(answers).toHaveLength(1));
    act(() => void router.navigate({ to: '/tasks/$taskId', params: { taskId: OTHER.id } }));
    await settle();
    await answerDelete();
    openOther();
    expect(await screen.findByDisplayValue(OTHER.title)).toBeTruthy();
    expect(path()).toBe(`/tasks/${OTHER.id}`);
  });

  it('답을 기다리다 다른 업무의 상세로 옮기면 그 업무는 그대로고, 그 업무를 지우면 오늘로 간다', async () => {
    const { answers, answerDelete, router, path } = await openDetail();
    await pressDelete();
    await waitFor(() => expect(answers).toHaveLength(1));
    await act(() => router.navigate({ to: '/tasks/$taskId', params: { taskId: OTHER.id } }));
    expect(await screen.findByDisplayValue(OTHER.title)).toBeTruthy();
    expect(await isDeleting()).toBe(false);
    await answerDelete();
    expect(path()).toBe(`/tasks/${OTHER.id}`);
    expect(screen.getByDisplayValue(OTHER.title)).toBeTruthy();
    expect(await isDeleting()).toBe(false);

    await pressDelete();
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => answers[1]?.resolve());
    await waitFor(() => expect(path()).toBe('/today'));
  });
});
