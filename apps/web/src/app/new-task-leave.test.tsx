// @vitest-environment jsdom
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { type Project, type Task, type TaskScope, TRPC_ENDPOINT, type User } from '@tooday/shared';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { project, task } from '@/entities/task/offline.fixture';
import { getRouter } from '@/router';
import { getDictionary, resolveLocale } from '@/shared/i18n';
import { formatDuration } from '@/shared/time';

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
const metaRow = (label: string) => screen.findByRole('button', { name: new RegExp(`^${label}`) });
const readForm = async () => ({
  title: (await titleInput()).value,
  project: (await metaRow(t.taskNew.project)).textContent,
  schedule: (await metaRow(t.taskNew.time)).textContent,
});
const openSheet = async (label: string) => {
  fireEvent.click(await metaRow(label));
  return screen.findByRole('dialog');
};
const sheetClosed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const pickProject = async (name: string) => {
  fireEvent.click(within(await openSheet(t.taskNew.project)).getByRole('button', { name }));
  await sheetClosed();
};
const pickSchedule = async (startAt: string, durationMin: number) => {
  const sheet = await openSheet(t.taskNew.time);
  fireEvent.change(sheet.querySelector('input[type="time"]') as HTMLInputElement, { target: { value: startAt } });
  const duration = within(sheet).getByText(formatDuration(t, durationMin));
  fireEvent.click(duration);
  await waitFor(() => expect(duration.closest('button')?.dataset.state).toBe('on'));
  fireEvent.click(within(sheet).getByRole('button', { name: t.schedule.apply }));
  await sheetClosed();
};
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
      return gate.resolve;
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
    hold,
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

describe('새 업무를 만드는 답이 왔을 때 (T322)', () => {
  it.each([
    { name: '화면에 그대로 있으면', wrapper: undefined },
    { name: '개발 모드처럼 effect가 두 번 돌아도', wrapper: StrictMode },
  ])('$name 오늘로 가고, 뒤로 가면 빈 새 업무 화면이다', async ({ wrapper }) => {
    const { create, answer, back, path } = await openNewTask({ wrapper });
    await create('우유');
    await answer();
    expect(await todayOpened()).toBeTruthy();
    expect(path()).toBe('/today');
    back();
    expect((await titleInput()).value).toBe('');
    expect(path()).toBe('/tasks/new');
  });

  it('같은 화면에서 검색 값만 바뀌었으면 오늘로 간다', async () => {
    const { create, answer, changeSearch, path } = await openNewTask();
    await create('우유');
    changeSearch();
    await settle();
    await answer();
    expect(await todayOpened()).toBeTruthy();
    expect(path()).toBe('/today');
  });

  it('오늘이 열리는 동안에는 다시 만들 수 없다', async () => {
    const { create, titles, answer, pressAgain, hold, path } = await openNewTask();
    const openToday = hold('range');
    await create('우유');
    await answer();
    expect(await isCreating()).toBe(true);
    await pressAgain();
    openToday();
    expect(await todayOpened()).toBeTruthy();
    expect(path()).toBe('/today');
    expect(titles()).toEqual(['우유']);
  });

  it('오늘이 열리는 동안 뒤로 가면 처음 연 것과 같은 새 업무 화면이고, 만든 것이 다시 나가지 않는다', async () => {
    const { create, titles, answer, back, pressAgain, hold, path } = await openNewTask();
    const openToday = hold('range');
    const untouched = await readForm();
    await pickProject(PROJECT.name);
    await pickSchedule('10:00', 60);
    const filled = await readForm();
    expect(filled.project).toContain(PROJECT.name);
    expect(filled.schedule).toContain('10:00');
    expect(filled.schedule).toContain(formatDuration(t, 60));
    await create('우유');
    await answer();
    back();
    await waitFor(async () => expect(await isCreating()).toBe(false));
    expect(path()).toBe('/tasks/new');
    expect(await readForm()).toEqual(untouched);
    await pressAgain();
    openToday();
    await settle();
    expect(path()).toBe('/tasks/new');
    expect(titles()).toEqual(['우유']);

    await create('빵');
    await answer(1);
    expect(await todayOpened()).toBeTruthy();
  });

  it('뒤로 가서 열린 화면에 그대로 머문다', async () => {
    const { create, answer, back, path } = await openNewTask();
    await create('우유');
    back();
    expect(await projectOpened()).toBeTruthy();
    await answer();
    expect(path()).toBe(PROJECT_PATH);
    expect(await projectOpened()).toBeTruthy();
  });

  it('뒤로 간 화면이 열리는 사이면 그 화면으로 가고, 열릴 때까지 다시 만들 수 없다', async () => {
    const { create, titles, answer, back, pressAgain, hold, path } = await openNewTask();
    const openProject = hold('project');
    await create('우유');
    back();
    await settle();
    await answer();
    expect((await titleInput()).value).toBe('우유');
    expect(await isCreating()).toBe(true);
    await pressAgain();
    openProject();
    expect(await projectOpened()).toBeTruthy();
    await settle();
    expect(path()).toBe(PROJECT_PATH);
    expect(titles()).toEqual(['우유']);
  });

  it('뒤로 간 화면이 열리는 사이에 만들기를 눌러도 그 화면으로 간다', async () => {
    const { create, answer, back, hold, path } = await openNewTask();
    const openProject = hold('project');
    back();
    await settle();
    await create('우유');
    await answer();
    openProject();
    expect(await projectOpened()).toBeTruthy();
    await settle();
    expect(path()).toBe(PROJECT_PATH);
  });

  it.each([
    { name: '돌아오기 전에', answerFirst: true },
    { name: '돌아온 뒤에', answerFirst: false },
  ])('뒤로 간 화면이 열리기 전에 새 업무로 돌아오면, 답이 $name 와도 오늘로 간다', async ({ answerFirst }) => {
    const { create, titles, answer, back, forward, hold, path } = await openNewTask();
    const openProject = hold('project');
    await create('우유');
    back();
    await settle();
    if (answerFirst) await answer();
    forward();
    if (!answerFirst) await answer();
    expect(await todayOpened()).toBeTruthy();
    openProject();
    await settle();
    expect(path()).toBe('/today');
    expect(titles()).toEqual(['우유']);
  });

  it('나갔다가 새 업무 화면을 다시 열어 쓰던 중이면 쓰던 글과 함께 머물고, 그것을 만들면 오늘로 간다', async () => {
    const { create, answer, back, forward, path } = await openNewTask();
    await create('우유');
    back();
    expect(await projectOpened()).toBeTruthy();
    forward();
    fireEvent.change(await titleInput(), { target: { value: '빵' } });
    await answer();
    expect(path()).toBe('/tasks/new');
    expect((await titleInput()).value).toBe('빵');

    await create('빵');
    await answer(1);
    expect(await todayOpened()).toBeTruthy();
    expect(path()).toBe('/today');
  });

  it('답을 잃어 저절로 다시 보내는 동안 나가도 머물고, 같은 id로 보낸다', async () => {
    const { create, creates, answer, back, path } = await openNewTask();
    await create('우유');
    back();
    expect(await projectOpened()).toBeTruthy();
    await act(async () => creates[0]?.gate.reject(new TypeError('Failed to fetch')));
    await waitFor(() => expect(creates).toHaveLength(2), { timeout: 3000 });
    await answer(1);
    expect(path()).toBe(PROJECT_PATH);
    expect(creates[1]?.id).toBe(creates[0]?.id);
  });
});
