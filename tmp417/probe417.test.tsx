// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Task, TaskPatch } from '@tooday/shared';
import { MutationCache } from '@tanstack/react-query';
import { StrictMode, Suspense, use, useState } from 'react';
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

let hide: (v: boolean) => void = () => {};
const never = new Promise(() => {});
function Hider() { const [h, set] = useState(false); hide = set; if (h) use(never); return null; }
async function openDetail({ slow = false, strict = false, slowRemove = false } = {}) {
  const log: string[] = []; const removes: ((e?: Error) => void)[] = [];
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
    patches.push(patch); log.push(`저장 ${patch.title}`);
    if (slow) await new Promise<void>((resolve, reject) => answers.push((error) => (error ? reject(error) : resolve())));
    if (!rows.has(id)) { log.push('저장이 404'); throw new Error('404'); }
    save(id, patch);
    return { task: saved(id) };
  };
  const removed: Task[] = [];
  transport.remove = async (id) => {
    log.push('삭제'); if (slowRemove) await new Promise<void>((resolve, reject) => removes.push((e) => (e ? reject(e) : resolve())));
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
            <Hider />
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
    log, removes, rows,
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
const watch = () => { const bad: string[] = []; const on = (e: unknown) => void bad.push(String(e)); process.on('unhandledRejection', on); return { bad, stop: () => process.off('unhandledRejection', on) }; };
describe('probe417', () => {
  for (const end of ['그냥 떠남', '칸을 나간 뒤 떠남'] as const) for (const ok of [true, false]) it(`지우는 중 ${end} ${ok}`, async () => {
    const w = watch(); const o = await openDetail({ slowRemove: true }); edit(OURS); await o.removeHere();
    if (end !== '그냥 떠남') await leave();
    cleanup(); await settled(); const before = [...o.log];
    await act(async () => { o.removes.shift()?.(ok ? undefined : new Error('503')); await settled(); await settled(); }); w.stop();
    say(`지우는 답을 기다리는 중 ${end}, 삭제 ${ok ? '성공' : '실패'}: 답 전`, before, '모두', o.log, '행', o.rows.get(task.id)?.title ?? '없음', '화면 캐시', o.cache.tasks.get(task.id)?.title ?? '없음', '거절', w.bad);
  });
  for (const strict of [false, true]) for (const ok of [true, false]) for (const first of [false, true]) it(`답 ${strict} ${ok} ${first}`, async () => {
    const w = watch(); const o = await openDetail({ slow: true, strict }); const shown = () => o.cache.tasks.get(task.id)?.title;
    if (first) { edit(`${OURS}1`); await leave(); }
    edit(OURS); const pre = o.patches.length; cleanup(); await settled(); const during = shown();
    if (first) await o.answer(ok ? undefined : new Error('503'));
    await o.answer(ok ? undefined : new Error('503')); await settled(); await settled(); w.stop();
    say(`떠나며 저장, 답 ${ok ? '성공' : '실패'}${first ? ', 앞 저장이 도는 중' : ''}${strict ? ', StrictMode' : ''}: 떠나기 전 요청`, pre, '모두', o.patches.map((x) => x.title), '답 전 화면 캐시', during, '답 뒤 화면 캐시', shown(), '서버', o.saved().title, '거절', w.bad);
  });
  it('가려짐', async () => { const o = await openDetail(); edit(OURS); act(() => hide(true)); await act(settled); say('Suspense로 가려진 동안 저장', o.patches, '쓴 글', field_()); act(() => hide(false)); await act(settled); say('다시 보인 뒤 저장', o.patches, '쓴 글', field_()); cleanup(); await settled(); say('떠난 뒤 저장', o.patches); });
  for (const end of ['그냥 떠남', '칸을 나간 뒤 떠남'] as const) it(`남는 mutation ${end}`, async () => {
    const made: { observers?: unknown; state: { status: string } }[] = []; const caches2 = new Set<MutationCache>();
    const real = MutationCache.prototype.add; const spy = vi.spyOn(MutationCache.prototype, 'add').mockImplementation(function (this: MutationCache, m) { caches2.add(this); made.push(m as never); return real.call(this, m); });
    const o = await openDetail(); edit(OURS);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      if (end !== '그냥 떠남') await act(async () => { field().blur(); await vi.advanceTimersByTimeAsync(5); });
      cleanup(); await vi.advanceTimersByTimeAsync(50); const soon = [...caches2].map((c) => c.getAll().length);
      await vi.advanceTimersByTimeAsync(20 * 60_000);
      say(`${end}: 만든 mutation`, made.length, '상태', made.map((m) => m.state.status), '바로 뒤 남은 수', soon, '20분 뒤 남은 수', [...caches2].map((c) => c.getAll().length), '저장', o.patches);
    } finally { vi.useRealTimers(); spy.mockRestore(); }
  });
});
const field_ = () => (document.querySelector('input[aria-label]') as HTMLInputElement | null)?.value ?? '칸 없음';
