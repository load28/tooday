// @vitest-environment jsdom
import { MutationCache } from '@tanstack/react-query';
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
let opened = 0;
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
  const at = performance.now();
  let last = at;
  let longest = 0;
  const watch = setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  }, 5);
  const { rerender } = render(detailOf(task.id));
  const rendered = performance.now() - at;
  const shown = new MutationObserver(() => {
    if (document.body.innerText !== undefined || document.querySelector('button')) shownAt = Math.min(shownAt, performance.now() - at);
  });
  let shownAt = Number.POSITIVE_INFINITY;
  shown.observe(document.body, { childList: true, subtree: true });
  const scheduleRow = await screen.findByRole('button', { name: new RegExp(`^${t.taskDetail.time}`) }, { timeout: 20_000 });
  clearInterval(watch);
  shown.disconnect();
  opened += 1;
  if (opened <= 2) console.log(`M|${opened}번째 render ${rendered.toFixed(0)} 처음 보임 ${shownAt.toFixed(0)} 찾음 ${(performance.now() - at).toFixed(0)} 가장 긴 멈춤 ${longest.toFixed(0)}`);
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
  vi.useRealTimers();
  vi.restoreAllMocks();
  cleanup();
  await Promise.all(caches.splice(0).map((cache) => cache.dispose()));
});

describe('상세에서 시각만 바꾸면 다른 기기가 바꾼 길이를 덮지 않는다 (T392)', () => {
  it('상세를 연 뒤 시트를 열기 전에 바뀐 길이', { timeout: 60_000 }, async () => {
    const { patches, saved, openSheet, changeElsewhere } = await openDetail();
    await changeElsewhere({ durationMin: 90 });
    await applyStartAt(await openSheet(), '11:00');
    expect(patches).toEqual([{ startAt: '11:00' }]);
    expect(saved()).toMatchObject({ startAt: '11:00', durationMin: 90 });
  });

  it('시트를 열어 둔 사이 바뀐 길이. 시트에도 바뀐 길이가 보인다', async () => {
    const { patches, saved, openSheet, changeElsewhere } = await openDetail();
    const sheet = await openSheet();
    await changeElsewhere({ durationMin: 90 });
    const chosen = screen.getByRole('radio', { name: formatDuration(t, 90) });
    await waitFor(() => expect(chosen.getAttribute('data-state')).toBe('on'));
    await applyStartAt(sheet, '11:00');
    expect(patches).toEqual([{ startAt: '11:00' }]);
    expect(saved()).toMatchObject({ startAt: '11:00', durationMin: 90 });
  });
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

describe('상세의 제목은 고친 것만 저장한다 (T393)', () => {
  it.each([
    { when: '되돌린 뒤', before: [OURS, task.title], after: [] },
    { when: '되돌리기 전', before: [OURS], after: [task.title] },
    { when: '뒤에 빈칸을 남기고 되돌린 뒤', before: [OURS, `${task.title} `], after: [] },
  ])('고쳤다가 되돌려 두면, $when 다른 기기가 바꾼 제목을 덮지 않고 칸을 나갈 때 그 제목이 보인다', async ({ before, after }) => {
    const { patches, changeElsewhere } = await openDetail();
    edit(...before);
    await changeElsewhere({ title: THEIRS });
    expect(field().value).toBe(before.at(-1));
    for (const text of after) type(text);
    await leave();
    expect(patches).toEqual([]);
    expect(field().value).toBe(THEIRS);
  });

  it('다른 기기가 바꾼 제목에서 고치기 시작했다가 되돌린 것도 고치지 않은 것이다', async () => {
    const { patches, changeElsewhere } = await openDetail();
    await changeElsewhere({ title: THEIRS });
    edit(`${THEIRS}!`, THEIRS);
    await changeElsewhere({ title: '또 바뀐 제목' });
    await leave();
    expect(patches).toEqual([]);
  });

  it('고친 제목은 그사이 다른 기기가 바꿨어도 저장한다', async () => {
    const { patches, changeElsewhere } = await openDetail();
    edit(OURS);
    await changeElsewhere({ title: THEIRS });
    await leave();
    expect(patches).toEqual([{ title: OURS }]);
    await waitFor(() => expect(field().value).toBe(OURS));
  });

  it('다른 기기가 먼저 같은 제목으로 바꿨으면 보내지 않고, 그 뒤 바뀐 제목이 보인다', async () => {
    const { patches, changeElsewhere } = await openDetail();
    edit(OURS);
    await changeElsewhere({ title: OURS });
    await leave();
    await changeElsewhere({ title: THEIRS });
    expect(patches).toEqual([]);
    expect(field().value).toBe(THEIRS);
  });

  it.each(['', '  '])('비우면 비어 보이고, 그대로 나가면 보내지 않고 저장된 제목이 다시 보인다 %j', async (blank) => {
    const { patches } = await openDetail();
    edit(blank);
    expect(field().value).toBe(blank);
    await leave();
    expect(patches).toEqual([]);
    expect(field().value).toBe(task.title);
  });

  it('Escape를 누르면 고친 것을 버리고, 그 뒤 다른 기기가 바꾼 제목이 보인다', async () => {
    const { patches, changeElsewhere } = await openDetail();
    edit(OURS);
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(field().value).toBe(task.title);
    await changeElsewhere({ title: THEIRS });
    expect(field().value).toBe(THEIRS);
    await leave();
    expect(patches).toEqual([]);
  });

  it.each([{ isComposing: false }, { isComposing: true }])('Enter를 누르면 칸을 나가며 한 번 저장한다 %o', async (key) => {
    const { patches } = await openDetail();
    edit(OURS);
    await act(async () => fireEvent.keyDown(field(), { key: 'Enter', ...key }));
    expect(document.activeElement).not.toBe(field());
    expect(patches).toEqual([{ title: OURS }]);
  });

  it('저장이 끝나기 전에 화면을 떠나도 저장한다', async () => {
    const { saved, answer } = await openDetail({ slow: true });
    edit(OURS);
    await leave();
    cleanup();
    await answer();
    expect(saved().title).toBe(OURS);
  });

  it('칸을 나가지 않은 채 화면을 떠나도 고친 제목을 한 번 저장한다 (T398)', async () => {
    const { patches, saved } = await openDetail();
    edit(OURS);
    cleanup();
    await settled();
    expect(patches).toEqual([{ title: OURS }]);
    expect(saved().title).toBe(OURS);
  });

  it('고친 제목은 그사이 다른 기기가 바꿨어도 화면을 떠날 때 저장한다 (T398)', async () => {
    const { patches, saved, changeElsewhere } = await openDetail();
    edit(OURS);
    await changeElsewhere({ title: THEIRS });
    cleanup();
    await settled();
    expect(patches).toEqual([{ title: OURS }]);
    expect(saved().title).toBe(OURS);
  });

  it('화면을 떠나며 저장한 기록은 남지 않고 지워진다 (T398)', async () => {
    const build = vi.spyOn(MutationCache.prototype, 'build');
    const { patches } = await openDetail();
    edit(OURS);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    cleanup();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(patches).toEqual([{ title: OURS }]);
    expect(build.mock.contexts.map((cache) => (cache as MutationCache).getAll())).toEqual([[]]);
  });

  it('칸을 나가지 않은 채 다른 업무로 옮겨 가면 고친 제목을 앞의 업무에 저장한다 (T398)', async () => {
    const { patches, saved, moveTo } = await openDetail();
    edit(OURS);
    await moveTo(otherTask.id);
    await act(settled);
    expect(patches).toEqual([{ title: OURS }]);
    expect([saved().title, saved(otherTask.id).title]).toEqual([OURS, otherTask.title]);
    expect(field().value).toBe(otherTask.title);
  });

  it.each([
    { left: '고치지 않은 채', texts: [] },
    { left: '고쳤다가 되돌린 채', texts: [OURS, task.title] },
    { left: '비운 채', texts: ['  '] },
  ])('$left 화면을 떠나면 다른 기기가 바꾼 제목을 덮지 않는다 (T398)', async ({ texts }) => {
    const { patches, changeElsewhere } = await openDetail();
    edit(...texts);
    await changeElsewhere({ title: THEIRS });
    cleanup();
    await settled();
    expect(patches).toEqual([]);
  });

  it('Escape로 버린 뒤 화면을 떠나면 저장하지 않는다 (T398)', async () => {
    const { patches } = await openDetail();
    edit(OURS);
    fireEvent.keyDown(field(), { key: 'Escape' });
    cleanup();
    await settled();
    expect(patches).toEqual([]);
  });

  it.each([
    { left: '내가 지운 뒤', prepare: 'removeHere' },
    { left: '다른 기기가 지운 뒤', prepare: 'removeElsewhere' },
    { left: '세션이 끝난 뒤', prepare: 'endSession' },
  ] as const)('$left 화면을 떠나면 고친 제목을 보내지 않는다 (T398)', async ({ prepare }) => {
    const { patches, ...opened } = await openDetail();
    edit(OURS);
    await opened[prepare]();
    cleanup();
    await settled();
    expect(patches).toEqual([]);
  });

  it('칸을 나가며 보낸 저장이 도는 동안 화면을 떠나도 다시 보내지 않는다 (T398)', async () => {
    const { patches, answer } = await openDetail({ slow: true });
    edit(OURS);
    await leave();
    cleanup();
    await answer();
    expect(patches).toEqual([{ title: OURS }]);
  });

  it.each([
    { wrote: '이어 쓴 글', text: `${OURS}!` },
    { wrote: '되돌린 처음 제목', text: task.title },
  ])('저장이 도는 동안 다시 고친 제목도 화면을 떠날 때 저장한다. $wrote (T398)', async ({ text }) => {
    const { patches, saved, answer } = await openDetail({ slow: true });
    edit(OURS);
    await leave();
    edit(text);
    cleanup();
    await answer();
    await answer();
    expect(patches).toEqual([{ title: OURS }, { title: text }]);
    expect(saved().title).toBe(text);
  });

  it('저장이 실패해 남은 제목은 화면을 떠날 때 다시 저장한다 (T398)', async () => {
    const { patches, saved, answer } = await openDetail({ slow: true });
    edit(OURS);
    await leave();
    await answer(new Error('offline'));
    expect(field().value).toBe(OURS);
    cleanup();
    await answer();
    expect(patches).toEqual([{ title: OURS }, { title: OURS }]);
    expect(saved().title).toBe(OURS);
  });

  it('저장이 끝나면 고친 글을 놓아, 그 뒤 다른 기기가 바꾼 제목이 보인다', async () => {
    const { saved, changeElsewhere } = await openDetail();
    edit(OURS);
    await leave();
    await waitFor(() => expect(saved().title).toBe(OURS));
    await changeElsewhere({ title: THEIRS });
    expect(field().value).toBe(THEIRS);
  });
});

describe('상세의 제목을 저장하는 동안 다시 고친다 (T393)', () => {
  it('처음 제목으로 되돌리면 그것도 저장한다', async () => {
    const { patches, saved, answer } = await openDetail({ slow: true });
    edit(OURS);
    await leave();
    edit(task.title);
    await leave();
    await answer();
    await answer();
    expect(patches).toEqual([{ title: OURS }, { title: task.title }]);
    expect(saved().title).toBe(task.title);
  });

  it.each([
    { how: '끝나도', error: undefined, title: OURS },
    { how: '실패해도', error: new Error('실패'), title: task.title },
  ])('이어 쓴 글은 저장이 $how 남는다', async ({ error, title }) => {
    const { saved, answer } = await openDetail({ slow: true });
    edit(OURS);
    await leave();
    edit(`${OURS}!`);
    await answer(error);
    expect(saved().title).toBe(title);
    expect(field().value).toBe(`${OURS}!`);
  });

  it('저장이 겹친 동안 앞서 보낸 제목으로 고쳐 쓰면, 앞 저장이 끝나도 쓴 글이 남는다', async () => {
    const { answer } = await openDetail({ slow: true });
    edit(OURS);
    await leave();
    edit(`${OURS}!`);
    await leave();
    edit(OURS);
    await answer();
    expect(field().value).toBe(OURS);
  });

  it('끝에 빈칸을 쓰고 있을 때 저장이 끝나도 그 빈칸이 남는다', async () => {
    const { answer } = await openDetail({ slow: true });
    edit(OURS);
    await leave();
    edit(`${OURS} `);
    await answer();
    expect(field().value).toBe(`${OURS} `);
  });

  it('비우고 나가면 보내지 않고 저장하는 제목이 다시 보인다', async () => {
    const { patches, answer } = await openDetail({ slow: true });
    edit(OURS);
    await leave();
    edit('');
    await leave();
    expect(field().value).toBe(OURS);
    await answer();
    expect(patches).toEqual([{ title: OURS }]);
  });

  it('손대지 않고 나와도 쓴 제목을 놓지 않아, 저장이 실패하면 다시 저장할 수 있다', async () => {
    const { patches, saved, answer } = await openDetail({ slow: true });
    edit(OURS);
    await leave();
    edit();
    await leave();
    await answer(new Error('실패'));
    expect(field().value).toBe(OURS);
    edit();
    await leave();
    await answer();
    expect(patches).toEqual([{ title: OURS }, { title: OURS }]);
    expect(saved().title).toBe(OURS);
  });

  it.each([
    [`${OURS} `, OURS],
    [OURS, `${OURS} `],
  ])('저장하는 제목과 빈칸만 다르면, 저장이 끝난 뒤 다른 기기가 바꾼 제목이 보인다 %j', async (first, second) => {
    const { patches, changeElsewhere, answer } = await openDetail({ slow: true });
    edit(first);
    await leave();
    edit(second);
    await leave();
    await answer();
    await changeElsewhere({ title: THEIRS });
    expect(patches).toEqual([{ title: OURS }]);
    expect(field().value).toBe(THEIRS);
  });

  it('다른 업무로 옮기면, 늦게 끝난 저장이 그 업무에서 쓰던 제목을 건드리지 않는다', async () => {
    const { patches, saved, moveTo, answer } = await openDetail({ slow: true });
    edit(OURS);
    await leave();
    await moveTo(otherTask.id);
    edit(OURS);
    await answer();
    expect(saved().title).toBe(OURS);
    expect(field().value).toBe(OURS);
    await leave();
    await answer();
    expect(patches).toEqual([{ title: OURS }, { title: OURS }]);
    expect(saved(otherTask.id).title).toBe(OURS);
  });

  it('이어 쓰다가 저장한 제목으로 되돌리면, 저장이 끝난 뒤 다른 기기가 바꾼 제목을 덮지 않는다', async () => {
    const { patches, changeElsewhere, answer } = await openDetail({ slow: true });
    edit(OURS);
    await leave();
    edit(`${OURS}!`);
    await answer();
    await changeElsewhere({ title: THEIRS });
    type(OURS);
    await leave();
    expect(patches).toEqual([{ title: OURS }]);
    expect(field().value).toBe(THEIRS);
  });
});

describe('상세의 제목을 저장하지 못하면 (T393)', () => {
  it.each([
    { when: '실패한 뒤에', reenter: ['fail', 'enter'] },
    { when: '실패하기 전에', reenter: ['enter', 'fail'] },
  ])('쓴 제목이 남고, $when 칸에 다시 들어갔다 나가면 다시 저장한다', async ({ reenter }) => {
    const { patches, saved, answer } = await openDetail({ slow: true });
    edit(OURS);
    await leave();
    for (const step of reenter) await (step === 'fail' ? answer(new Error('실패')) : edit());
    await screen.findByText(t.common.error.unexpected);
    expect(field().value).toBe(OURS);
    await leave();
    await answer();
    expect(patches).toEqual([{ title: OURS }, { title: OURS }]);
    expect(saved().title).toBe(OURS);
  });

  it('처음 제목으로 되돌리면 고치지 않은 것이라, 다른 기기가 바꾼 제목을 덮지 않는다', async () => {
    const { patches, changeElsewhere, answer } = await openDetail({ slow: true });
    edit(OURS);
    await changeElsewhere({ title: THEIRS });
    await leave();
    await answer(new Error('실패'));
    edit(task.title);
    await leave();
    expect(patches).toEqual([{ title: OURS }]);
    expect(field().value).toBe(THEIRS);
  });

  it.each([
    { text: OURS, sent: [{ title: OURS }], shown: OURS },
    { text: task.title, sent: [], shown: THEIRS },
  ])('겹친 저장이 둘 다 실패하면 고치기 시작한 제목은 처음 제목이다. $text', async ({ text, sent, shown }) => {
    const { patches, changeElsewhere, answer } = await openDetail({ slow: true });
    edit(OURS);
    await leave();
    edit(`${OURS}!`);
    await leave();
    await answer(new Error('실패'));
    await answer(new Error('실패'));
    await changeElsewhere({ title: THEIRS });
    const before = patches.length;
    edit(text);
    await leave();
    expect(patches.slice(before)).toEqual(sent);
    expect(field().value).toBe(shown);
  });

  it('겹친 저장이 앞의 것만 되면 고치기 시작한 제목은 앞서 저장한 제목이다', async () => {
    const { patches, changeElsewhere, answer } = await openDetail({ slow: true });
    edit(OURS);
    await leave();
    edit(`${OURS}!`);
    await leave();
    await answer();
    await answer(new Error('실패'));
    edit(OURS);
    await changeElsewhere({ title: THEIRS });
    await leave();
    expect(patches).toEqual([{ title: OURS }, { title: `${OURS}!` }]);
    expect(field().value).toBe(THEIRS);
  });
});
