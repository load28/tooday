// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Task, TaskPatch } from '@tooday/shared';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { createOnlineOnlyTransport, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';
import { TaskDetailSheetStoreProvider } from '@/features/tasks/detail-sheet-store';
import { TaskDetailScreen } from '@/features/tasks/task-detail-screen';
import { getDictionary, I18nProvider } from '@/shared/i18n';
import { formatDuration } from '@/shared/time';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ history: { back: vi.fn() }, state: { isLoading: false } }),
}));

const t = getDictionary('ko');
const otherTask: Task = { ...task, id: 't2', title: '다른 업무' };
const caches: TaskServerCache[] = [];
const nextTask = () => new Promise((resolve) => setTimeout(resolve));
const settled = async () => {
  await nextTask();
  await nextTask();
};

async function openDetail({ slow = false } = {}) {
  const rows = new Map([task, otherTask].map((row) => [row.id, row]));
  const saved = (id = task.id) => rows.get(id) as Task;
  const answers: ((error?: Error) => void)[] = [];
  const patches: TaskPatch[] = [];
  let cursor = 1;
  const save = (id: string, patch: TaskPatch) => {
    cursor += 1;
    rows.set(id, { ...saved(id), ...patch, version: cursor });
  };
  const { transport } = createOnlineOnlyTransport();
  transport.snapshot = async () => ({ tasks: [...rows.values()], projects: [], cursor });
  transport.update = async ({ id, patch }) => {
    patches.push(patch);
    if (slow) await new Promise<void>((resolve, reject) => answers.push((error) => (error ? reject(error) : resolve())));
    save(id, patch);
    return { task: saved(id) };
  };
  transport.changes = async () => ({
    tasks: [...rows.values()].map((row) => ({ ...row, syncSeq: row.version, deleted: false })),
    projects: [],
    cursor,
    hasMore: false,
  });
  const cache = createTaskServerCache('u1', transport, { realtime: false });
  caches.push(cache);
  const detailOf = (taskId: string) => (
    <I18nProvider value={{ locale: 'ko', dictionary: t }}>
      <TaskServerCacheProvider cache={cache}>
        <TaskDetailSheetStoreProvider>
          <Suspense fallback={null}>
            <TaskDetailScreen taskId={taskId} />
          </Suspense>
        </TaskDetailSheetStoreProvider>
      </TaskServerCacheProvider>
    </I18nProvider>
  );
  const { rerender } = render(detailOf(task.id));
  const scheduleRow = await screen.findByRole('button', { name: new RegExp(`^${t.taskDetail.time}`) });
  return {
    patches,
    saved,
    moveTo: (taskId: string) => act(async () => rerender(detailOf(taskId))),
    openSheet: async () => {
      fireEvent.click(scheduleRow);
      return screen.findByRole('dialog');
    },
    changeElsewhere: (patch: TaskPatch) =>
      act(async () => {
        save(task.id, patch);
        await cache.pull();
      }),
    answer: (error?: Error) =>
      act(async () => {
        await settled();
        answers.shift()?.(error);
        await settled();
      }),
  };
}

async function applyStartAt(sheet: HTMLElement, startAt: string) {
  fireEvent.change(sheet.querySelector('input[type="time"]') as HTMLInputElement, { target: { value: startAt } });
  fireEvent.click(screen.getByRole('button', { name: t.schedule.apply }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

afterEach(async () => {
  cleanup();
  await Promise.all(caches.splice(0).map((cache) => cache.dispose()));
});

const OURS = `${task.title}!`;
const THEIRS = '다른 기기의 제목';

const field = () => screen.getByRole<HTMLInputElement>('textbox', { name: t.taskDetail.title });
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });

function edit(...texts: string[]) {
  act(() => field().focus());
  for (const text of texts) type(text);
}

const leave = () =>
  act(async () => {
    field().blur();
    await settled();
  });


const drop: Record<string, (d: Awaited<ReturnType<typeof openDetail>>) => Promise<unknown>> = {
  Escape: async () => { edit(); fireEvent.keyDown(field(), { key: 'Escape' }); },
  '비우고 나감': async () => { edit(''); await leave(); edit(); },
  '다른 업무로 갔다 옴': async (d) => { await d.moveTo(otherTask.id); await d.moveTo(task.id); edit(); },
};
for (const [how, go] of Object.entries(drop)) for (const text of [task.title, '딴 글'])
  it(`${how} ${text}`, async () => {
    const d = await openDetail({ slow: true });
    edit(OURS); await leave();
    await go(d);
    type(`${text}?`); type(text);
    await d.answer(new Error('x'));
    type(OURS); await leave();
    console.log(`M|저장 중 ${how}, "${text}" 씀, 실패, 앞 제목으로 고침: 보낸 것 ${d.patches.map((p) => p.title).join(' ')} 화면 ${field().value}`);
    await d.answer().catch(() => {});
  });
