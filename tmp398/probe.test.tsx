// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Task, TaskPatch } from '@tooday/shared';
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
  it('같은 제목 두 번', async () => { const o = await openDetail({ slow: true }); const done = Promise.all([o.cache.commands.renameTask({ taskId: task.id, title: OURS }), o.cache.commands.renameTask({ taskId: task.id, title: OURS })]); for (let i = 0; i < 3; i += 1) await o.answer(); await done; say('같은 제목으로 명령을 잇따라 두 번', o.patches, '명령', o.asked()); });
  it('act 안에서 나간 직후', async () => { const o = await openDetail({ slow: true }); edit(OURS); act(() => field().blur()); cleanup(); await settled(); for (let i = 0; i < 3; i += 1) await o.answer(); say('나간 직후(act) 떼어짐', o.patches, '명령', o.asked()); });
  it('같은 묶음', async () => { const o = await openDetail({ slow: true }); edit(OURS); act(() => { field().blur(); cleanup(); }); await settled(); for (let i = 0; i < 3; i += 1) await o.answer(); say('나가기와 떼기를 한 묶음에', o.patches, '명령', o.asked()); });
  it('마이크로태스크', async () => { const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }; for (const n of [0, 1, 2, 3, 5, 8, 12, 20, 40, -1]) { const o = await openDetail({ slow: true }); edit(OURS); g.IS_REACT_ACT_ENVIRONMENT = false; field().blur(); if (n < 0) await nextTask(); for (let i = 0; i < n; i += 1) await Promise.resolve(); g.IS_REACT_ACT_ENVIRONMENT = true; cleanup(); await settled(); for (let i = 0; i < 3; i += 1) await o.answer(); say(`act 없이 나가고 마이크로태스크 ${n} 뒤 떼어짐`, o.patches, '명령', o.asked()); cleanup(); } });
  it('strict', async () => { const o = await openDetail({ strict: true }); await settled(); say('StrictMode 뜬 뒤', o.patches); edit(OURS); await act(settled); say('StrictMode 고친 뒤', o.patches); cleanup(); await settled(); say('StrictMode 떠난 뒤', o.patches); });
  for (const how of ['removeHere', 'removeElsewhere', 'endSession'] as const) it(how, async () => { const bad: unknown[] = []; const on = (e: unknown) => void bad.push(String(e)); process.on('unhandledRejection', on); const o = await openDetail(); edit(OURS); await o[how](); const a = o.asks(); cleanup(); await settled(); await settled(); process.off('unhandledRejection', on); say(how, '저장', o.patches, '읽기 요청', o.asks() - a, '처리 안 된 거절', bad); });
});
