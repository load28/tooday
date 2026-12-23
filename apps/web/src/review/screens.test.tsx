// @vitest-environment jsdom
import { onlineManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { type ReactNode, Suspense } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { AuthServerCacheProvider } from '@/entities/auth/context';
import { createAuthServerCache } from '@/entities/auth/server-cache';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { emptyInsights } from '@/entities/task/insights.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
import { LoginScreen } from '@/features/auth/login-screen';
import { SignupScreen } from '@/features/auth/signup-screen';
import { InsightsScreen } from '@/features/insights/insights-screen';
import { InsightsScreenStoreProvider } from '@/features/insights/insights-screen-store';
import { NewProjectSheet } from '@/features/projects/new-project-sheet';
import { TaskDetailSheetStoreProvider } from '@/features/tasks/detail-sheet-store';
import { NewTaskScreen } from '@/features/tasks/new-task-screen';
import { NewTaskSheetStoreProvider } from '@/features/tasks/new-task-sheet-store';
import { TaskDetailScreen } from '@/features/tasks/task-detail-screen';
import { TodayDateNavigationStoreProvider } from '@/features/today/date-navigation-store';
import { TodayScreen } from '@/features/today/today-screen';
import { getDictionary, I18nProvider } from '@/shared/i18n';

const mocks = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
  useRouter: () => ({ history: { back: vi.fn() } }),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));
const t = getDictionary('ko');
const NOW = new Date(2026, 8, 16, 12).getTime();
const task = { id: 't1', projectId: 'p1', title: '회의', date: '2026-09-16', startAt: '09:00', durationMin: 30, status: 'todo', version: 1 } as const;
const project = { id: 'p1', name: '앱', color: 'blue' } as const;
const user = { id: 'u1', email: 'one@example.com', name: '하나' };
const caches: { dispose(): Promise<void> }[] = [];

function show(node: ReactNode) {
  const send = vi.fn(async () => {
    if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
  });
  const task$ = createTaskServerCache(
    'u1',
    {
      snapshot: async () => ({ tasks: [task], projects: [project], cursor: 1 }),
      changes: async () => ({ tasks: [], projects: [], cursor: 1, hasMore: false }),
      update: async ({ patch }: any) => (await send(), { task: { ...task, ...patch, version: 2 } }),
      create: async (input: any) => (await send(), { task: { ...task, ...input } }),
      remove: async (id: string) => (await send(), { id }),
      createProject: async (input: any) => (await send(), { project: { ...project, ...input }, syncSeq: 2 }),
      subscribe: () => () => {},
      summaries: async () => ({ projects: [] }),
      insights: async () => ({ ...emptyInsights({ today: '2026-09-16', days: 28 }), overdue: { count: 1, tasks: [{ ...task, id: 'old', title: '밀린 일', date: '2026-09-01' }] } }),
    } as any,
    { realtime: false },
  );
  const auth = createAuthServerCache({
    getCurrentUser: async () => ({ user }),
    login: async () => (await send(), user),
    signup: async () => (await send(), user),
    logout: send, changePassword: send, logoutAll: send, deleteAccount: send, clearUserData: async () => {},
  });
  caches.push(task$, auth);
  render(
    <I18nProvider value={{ locale: 'ko', dictionary: t }}>
      <AuthServerCacheProvider cache={auth}>
        <TaskServerCacheProvider cache={task$}>
          <Suspense fallback={null}>{node}</Suspense>
        </TaskServerCacheProvider>
      </AuthServerCacheProvider>
    </I18nProvider>,
  );
  return send;
}
afterEach(async () => {
  cleanup();
  onlineManager.setOnline(true);
  mocks.navigate.mockReset();
  await Promise.all(caches.splice(0).map((c) => c.dispose()));
});
const sleep = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const detail = () => (
  <TaskDetailSheetStoreProvider>
    <TaskDetailScreen taskId="t1" />
  </TaskDetailSheetStoreProvider>
);
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const sheetRow = async (name: string | RegExp) => within(await screen.findByRole('dialog')).getByRole('button', { name });
const newTask = () => (
  <NewTaskSheetStoreProvider>
    <NewTaskScreen now={NOW} renderNewProjectSheet={() => null} />
  </NewTaskSheetStoreProvider>
);
const unexpected = t.common.error.unexpected;
type Case = [name: string, node: () => ReactNode, press: () => Promise<void>, state: () => Promise<string>];
const cases: Case[] = [
  ['오늘: 완료 토글', () => <TodayDateNavigationStoreProvider><TodayScreen now={NOW} /></TodayDateNavigationStoreProvider>,
    async () => void fireEvent.click(await button(t.today.toggleDone)),
    async () => `완료 표시 ${(await button(t.today.toggleDone)).getAttribute('aria-pressed')}`],
  ['상세: 제목', detail,
    async () => {
      const input = await screen.findByRole('textbox', { name: t.taskDetail.title });
      fireEvent.change(input, { target: { value: '새 제목' } });
      fireEvent.blur(input);
    },
    async () => `입력 칸 ${screen.getByRole<HTMLInputElement>('textbox', { name: t.taskDetail.title }).value}`],
  ['상세: 상태', detail,
    async () => {
      fireEvent.click(await button(t.common.status.todo));
      fireEvent.click(await sheetRow(t.common.status.done));
    },
    async () => `할 일 표시 ${screen.queryAllByText(t.common.status.todo).length > 0}`],
  ['상세: 프로젝트', detail,
    async () => {
      fireEvent.click(await button(/^프로젝트/));
      fireEvent.click(await sheetRow(t.common.noProject));
    },
    async () => `앱 표시 ${screen.queryAllByText('앱').length > 0}`],
  ['상세: 일정', detail,
    async () => {
      fireEvent.click(await button(/^시간/));
      const dialog = within(await screen.findByRole('dialog'));
      const input = document.querySelector<HTMLInputElement>('input[type="time"]');
      if (!input) throw new Error('시각 칸이 없다');
      fireEvent.change(input, { target: { value: '10:00' } });
      fireEvent.click(dialog.getByRole('button', { name: t.schedule.apply }));
    },
    async () => `09:00 표시 ${screen.queryAllByText(/09:00/).length > 0}`],
  ['상세: 삭제', detail,
    async () => void fireEvent.click(await button(t.taskDetail.delete)),
    async () => `삭제 버튼 잠김 ${screen.getAllByRole<HTMLButtonElement>('button').at(-1)?.disabled}`],
  ['새 업무', newTask,
    async () => {
      fireEvent.change(await screen.findByRole('textbox'), { target: { value: '새 업무' } });
      fireEvent.click(await button(t.taskNew.create));
    },
    async () => `만들기 잠김 ${screen.getAllByRole<HTMLButtonElement>('button').at(-1)?.disabled}`],
  ['새 프로젝트', () => <NewProjectSheet open onClose={() => {}} onCreated={mocks.navigate} />,
    async () => {
      fireEvent.change(await screen.findByLabelText(t.projectNew.nameLabel), { target: { value: '새 프로젝트' } });
      fireEvent.click(await button(t.projectNew.create));
    },
    async () => `만들기 잠김 ${screen.getAllByRole<HTMLButtonElement>('button').at(-1)?.disabled}`],
  ['인사이트: 오늘로', () => <InsightsScreenStoreProvider><InsightsScreen now={NOW} /></InsightsScreenStoreProvider>,
    async () => void fireEvent.click(await button(t.insights.overdue.moveToTodayLabel({ title: '밀린 일' }))),
    async () => `버튼 잠김 ${(await screen.findByRole<HTMLButtonElement>('button', { name: t.insights.overdue.moveToTodayLabel({ title: '밀린 일' }) })).disabled}`],
  ['인사이트: 완료', () => <InsightsScreenStoreProvider><InsightsScreen now={NOW} /></InsightsScreenStoreProvider>,
    async () => void fireEvent.click(await button(t.insights.overdue.complete)),
    async () => `버튼 잠김 ${(await screen.findByRole<HTMLButtonElement>('button', { name: t.insights.overdue.complete })).disabled}`],
  ['로그인', () => <LoginScreen />,
    async () => {
      fireEvent.change(document.querySelector('input[name="email"]') as Element, { target: { value: user.email } });
      fireEvent.change(document.querySelector('input[type="password"]') as Element, { target: { value: 'password' } });
      fireEvent.submit(document.querySelector('form') as Element);
    },
    async () => `제출 잠김 ${document.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled}`],
  ['가입', () => <SignupScreen />,
    async () => {
      fireEvent.change(document.querySelector('input[name="name"]') as Element, { target: { value: '하나' } });
      fireEvent.change(document.querySelector('input[name="email"]') as Element, { target: { value: user.email } });
      fireEvent.change(document.querySelector('input[type="password"]') as Element, { target: { value: 'password' } });
      fireEvent.submit(document.querySelector('form') as Element);
    },
    async () => `제출 잠김 ${document.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled}`],
];

it.each(cases)('%s', async (name, node, press, state) => {
  const send = show(node());
  await sleep(50);
  onlineManager.setOnline(false);
  await press();
  await sleep(600);
  const error = screen.queryAllByText(unexpected).length > 0;
  process.stdout.write(`SCREEN ${process.env.CASE} | ${name} | 오류 문구 ${error} | ${await state()} | 요청 ${send.mock.calls.length} | 이동 ${mocks.navigate.mock.calls.length}\n`);
  expect(error).toBe(true);
});
