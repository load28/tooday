// @vitest-environment jsdom
import { onlineManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ReactNode, Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { createOnlineOnlyTransport, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';
import { NewProjectSheet } from '@/features/projects/new-project-sheet';
import { TaskDetailSheetStoreProvider } from '@/features/tasks/detail-sheet-store';
import { NewTaskScreen } from '@/features/tasks/new-task-screen';
import { NewTaskSheetStoreProvider } from '@/features/tasks/new-task-sheet-store';
import { TaskDetailScreen } from '@/features/tasks/task-detail-screen';
import { TodayDateNavigationStoreProvider } from '@/features/today/date-navigation-store';
import { TodayScreen } from '@/features/today/today-screen';
import { getDictionary, I18nProvider } from '@/shared/i18n';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ history: { back: vi.fn() }, state: { location: { pathname: '/' } } }),
}));

const t = getDictionary('ko');
const now = new Date(2026, 8, 16, 12).getTime();
const caches: TaskServerCache[] = [];

const click = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }));
const type = async (label: string, value: string) => fireEvent.change(await screen.findByLabelText(label), { target: { value } });
const sheetClosed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const pickInSheet = async (row: string, option: string) => {
  await click(new RegExp(`^${row}`));
  await screen.findByRole('dialog');
  await click(option);
  await sheetClosed();
};

const today = (
  <TodayDateNavigationStoreProvider>
    <TodayScreen now={now} />
  </TodayDateNavigationStoreProvider>
);
const detail = (
  <TaskDetailSheetStoreProvider>
    <TaskDetailScreen taskId={task.id} />
  </TaskDetailSheetStoreProvider>
);
const newTask = (
  <NewTaskSheetStoreProvider>
    <NewTaskScreen now={now} renderNewProjectSheet={() => null} />
  </NewTaskSheetStoreProvider>
);
const newProject = <NewProjectSheet open onClose={() => {}} onCreated={() => {}} />;

const writes: { name: string; ui: ReactNode; write: () => Promise<unknown> }[] = [
  { name: '오늘의 완료', ui: today, write: () => click(t.today.toggleDone) },
  {
    name: '상세의 제목',
    ui: detail,
    write: async () => {
      await type(t.taskDetail.title, '새 제목');
      fireEvent.blur(screen.getByLabelText(t.taskDetail.title));
    },
  },
  { name: '상세의 상태', ui: detail, write: () => pickInSheet(t.common.status.todo, t.common.status.done) },
  { name: '상세의 프로젝트', ui: detail, write: () => pickInSheet(t.taskDetail.project, t.common.noProject) },
  {
    name: '상세의 일정',
    ui: detail,
    write: async () => {
      await click(new RegExp(`^${t.taskDetail.time}`));
      const sheet = await screen.findByRole('dialog');
      fireEvent.change(sheet.querySelector('input[type="time"]') as HTMLInputElement, { target: { value: '10:00' } });
      await click(t.schedule.apply);
      await sheetClosed();
    },
  },
  { name: '상세의 삭제', ui: detail, write: () => click(t.taskDetail.delete) },
  {
    name: '새 태스크',
    ui: newTask,
    write: async () => {
      await type(t.taskNew.titlePlaceholder, '새 태스크');
      await click(t.taskNew.create);
    },
  },
  {
    name: '새 프로젝트',
    ui: newProject,
    write: async () => {
      await type(t.projectNew.nameLabel, '새 프로젝트');
      await click(t.projectNew.create);
    },
  },
];

afterEach(async () => {
  cleanup();
  onlineManager.setOnline(true);
  await Promise.all(caches.splice(0).map((cache) => cache.dispose()));
});

describe('오프라인에서 누른 업무 화면의 쓰기 (T273)', () => {
  it.each(writes)('$name: 오류 문구를 보이고, 온라인이 된 뒤 다시 하면 문구가 사라진다', async ({ ui, write }) => {
    const { transport, send } = createOnlineOnlyTransport();
    const cache = createTaskServerCache('u1', transport, { realtime: false });
    caches.push(cache);
    render(
      <I18nProvider value={{ locale: 'ko', dictionary: t }}>
        <TaskServerCacheProvider cache={cache}>
          <Suspense fallback={null}>{ui}</Suspense>
        </TaskServerCacheProvider>
      </I18nProvider>,
    );

    onlineManager.setOnline(false);
    await write();
    expect(await screen.findByText(t.common.error.unexpected)).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(1);

    act(() => onlineManager.setOnline(true));
    await write();
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText(t.common.error.unexpected)).toBeNull());
  });
});
