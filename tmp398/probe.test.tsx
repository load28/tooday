// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Task, TaskPatch } from '@tooday/shared';
import { MutationCache } from '@tanstack/react-query';
import { StrictMode, Suspense } from 'react';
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

async function openDetail({ slow = false, strict = false } = {}) {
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
  const removed: Task[] = [];
  transport.remove = async (id) => {
    cursor += 1;
    removed.push({ ...saved(id), version: cursor });
    rows.delete(id);
    return { id };
  };
  transport.changes = async () => ({
    tasks: [
      ...[...rows.values()].map((row) => ({ ...row, syncSeq: row.version, deleted: false })),
      ...removed.map((row) => ({ ...row, syncSeq: row.version, deleted: true })),
    ],
    projects: [],
    cursor,
    hasMore: false,
  });
  let asks = 0;
  const snap = transport.snapshot; transport.snapshot = async (...a) => { asks += 1; return snap(...a); };
  const ch = transport.changes; transport.changes = async (...a) => { asks += 1; return ch(...a); };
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
  const { rerender } = render(detailOf(task.id), strict ? { wrapper: StrictMode } : {});
  const scheduleRow = await screen.findByRole('button', { name: new RegExp(`^${t.taskDetail.time}`) });
  let asked = 0;
  const real = cache.commands.renameTask; cache.commands.renameTask = (input) => { asked += 1; return real(input); };
  return {
    cache,
    asked: () => asked,
    asks: () => asks,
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
    removeHere: () =>
      act(async () => {
        fireEvent.click(screen.getByRole('button', { name: t.taskDetail.delete }));
        await settled();
      }),
    removeElsewhere: () =>
      act(async () => {
        await transport.remove(task.id, new AbortController().signal);
        await cache.pull();
      }),
    endSession: () => act(() => cache.dispose()),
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


const say = (...x: unknown[]) => console.log('M|', ...x.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))));
describe('probe', () => {
  for (const how of ['칸을 나간 뒤 떠남', '그냥 떠남'] as const) it(how, async () => {
    const seen = new Set<MutationCache>(); const build = MutationCache.prototype.build;
    const spy = vi.spyOn(MutationCache.prototype, 'build').mockImplementation(function (this: MutationCache, ...a: Parameters<typeof build>) { seen.add(this); return build.apply(this, a) as never; } as never);
    const o = await openDetail(); edit(OURS); if (how === '칸을 나간 뒤 떠남') await leave();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); cleanup();
    const count = () => [...seen].flatMap((c) => c.getAll()).map((m) => m.state.status);
    const at: unknown[] = []; for (const min of [0.1, 4, 2, 14]) { await vi.advanceTimersByTimeAsync(min * 60_000); at.push(count()); }
    vi.useRealTimers(); spy.mockRestore(); say(process.env.VARIANT ?? '', how, '저장', o.patches, '남은 기록 6초/4분/6분/20분', at);
  });
});
