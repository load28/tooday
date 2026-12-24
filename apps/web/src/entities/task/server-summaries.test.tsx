// @vitest-environment jsdom
import { useLiveSuspenseQuery } from '@tanstack/react-db';
import type { TaskChange } from '@tooday/shared';
import { act, Suspense } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTaskCacheSession } from '@/entities/task/cache-session';
import type { TaskHydration } from '@/entities/task/hydration';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { AccountChangedError, SyncCursorExpiredError } from '@/entities/task/ports';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';

const MINUTE = 60_000;
const summary = { ...project, totalCount: 1, doneCount: 0 };
const initial: TaskHydration = {
  userId: 'u1',
  cursor: 1,
  tasks: [task],
  projects: [project],
  scopes: [{ kind: 'projects' }, { kind: 'task', id: task.id }],
  summaries: [summary],
};
const closers: Array<() => Promise<void>> = [];

function openedByServer(hydration: TaskHydration | undefined) {
  let remote: TaskChange = { ...task, syncSeq: 1, deleted: false };
  const finish = () => {
    remote = { ...remote, status: 'done', version: remote.version + 1, syncSeq: remote.syncSeq + 1 };
  };
  const { transport } = createOnlineOnlyTransport();
  const readSummaries = vi.fn(async () => ({ projects: [{ ...summary, doneCount: remote.status === 'done' ? 1 : 0 }] }));
  const readChanges = vi.fn<typeof transport.changes>(async ({ cursor }) => ({
    tasks: remote.syncSeq > cursor ? [remote] : [],
    projects: [],
    cursor: remote.syncSeq,
    hasMore: false,
  }));
  transport.summaries = readSummaries;
  transport.changes = readChanges;
  transport.update = async () => {
    finish();
    const { syncSeq: _seq, deleted: _deleted, ...saved } = remote;
    return { task: saved };
  };
  const data = createTaskServerCache('u1', transport, { realtime: false, initial: hydration });
  closers.push(data.dispose);
  return { data, readSummaries, readChanges, finish };
}

function openedThenBrowsing() {
  vi.useFakeTimers();
  const server = openedByServer(initial);
  const { data, readChanges, finish } = server;
  const otherScreen = data.projectView().subscribeChanges(() => {});
  closers.unshift(async () => otherScreen.unsubscribe());
  return {
    ...server,
    async open() {
      await Promise.all([data.preloadSummaries(), vi.advanceTimersByTimeAsync(0)]);
      const view = data.summaryView();
      const subscription = view.subscribeChanges(() => {});
      await vi.advanceTimersByTimeAsync(0);
      return { doneCount: () => view.toArray[0]?.doneCount, leave: () => subscription.unsubscribe() };
    },
    changes: {
      '내가 끝냄': () => data.commands.setTaskStatus({ taskId: task.id, status: 'done' }),
      '다른 기기가 끝냄': () => {
        finish();
        return data.pull();
      },
      '다른 기기가 끝냈고 커서가 만료됨': () => {
        finish();
        readChanges.mockRejectedValueOnce(new SyncCursorExpiredError());
        return data.pull();
      },
    },
  };
}
type Open = ReturnType<typeof openedThenBrowsing>['open'];
type Change = keyof ReturnType<typeof openedThenBrowsing>['changes'];
const CHANGES = ['내가 끝냄', '다른 기기가 끝냄', '다른 기기가 끝냈고 커서가 만료됨'] as const satisfies readonly Change[];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  vi.useRealTimers();
});

function DoneCount({ data }: { data: TaskServerCache }) {
  const { data: rows } = useLiveSuspenseQuery(data.summaryView());
  return <p>{`${rows[0]?.doneCount}/${rows[0]?.totalCount}`}</p>;
}
const screenOf = (data: TaskServerCache) => (
  <Suspense fallback={<p>loading</p>}>
    <DoneCount data={data} />
  </Suspense>
);

async function drawnByServer() {
  const { data } = openedByServer(undefined);
  await Promise.all([data.preload({ kind: 'projects' }), data.preloadSummaries()]);
  return { html: renderToString(screenOf(data)), hydration: data.dehydrate() };
}

async function hydrateInBrowser(html: string, data: TaskServerCache) {
  const container = document.createElement('div');
  container.innerHTML = html;
  const shown = [container.textContent];
  const errors: unknown[] = [];
  const redraws = new MutationObserver(() => shown.push(container.textContent));
  redraws.observe(container, { childList: true, characterData: true, subtree: true });
  const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  const root = hydrateRoot(container, screenOf(data), { onRecoverableError: (error) => errors.push(error) });
  closers.unshift(async () => {
    redraws.disconnect();
    await act(async () => root.unmount());
  });
  await settle();
  return { shown, errors, settle };
}

describe('서버가 그려 보낸 프로젝트 집계 (T301)', () => {
  it('첫 HTML을 브라우저가 고쳐 그리거나 다시 읽지 않는다', async () => {
    const { html, hydration } = await drawnByServer();
    expect(html).toContain('0/1');
    const { data, readSummaries } = openedByServer(hydration);
    const { shown, errors } = await hydrateInBrowser(html, data);
    expect(shown).toEqual(['0/1']);
    expect(errors).toEqual([]);
    expect(readSummaries).not.toHaveBeenCalled();
  });

  it('프로젝트가 없는 사람의 빈 집계도 받은 답으로 쓰고 다시 읽지 않는다', async () => {
    const { data, readSummaries } = openedByServer({ ...initial, tasks: [], projects: [], summaries: [] });
    await data.preloadSummaries();
    expect(data.summaryView().toArray).toEqual([]);
    expect(readSummaries).not.toHaveBeenCalled();
  });

  it('브라우저가 처음 그리기 전에 온 변경은 첫 HTML을 그대로 그린 뒤에 보인다', async () => {
    const { html, hydration } = await drawnByServer();
    const { data, readSummaries, finish } = openedByServer(hydration);
    const read = readSummaries.getMockImplementation();
    let answer = () => {};
    readSummaries.mockImplementation(async () => {
      await new Promise<void>((resolve) => {
        answer = resolve;
      });
      return read?.() ?? { projects: [] };
    });
    finish();
    await data.pull();
    const { shown, errors, settle } = await hydrateInBrowser(html, data);
    expect(shown).toEqual(['0/1']);
    answer();
    await settle();
    expect(shown).toEqual(['0/1', '1/1']);
    expect(errors).toEqual([]);
    expect(readSummaries).toHaveBeenCalledTimes(1);
  });

  it.each(CHANGES)('화면을 처음 열기 전의 변경도 센다: %s', async (change) => {
    const { changes, open } = openedThenBrowsing();
    await changes[change]();
    expect((await open()).doneCount()).toBe(1);
  });

  describe.each(CHANGES)('화면을 떠난 사이: %s', (change) => {
    it.each([1, 6, 11, 60])('%i분 뒤 돌아와도 옛 값으로 되돌아가지 않는다', async (minutes) => {
      const { changes, open } = openedThenBrowsing();
      (await open()).leave();
      await changes[change]();
      await vi.advanceTimersByTimeAsync(minutes * MINUTE);
      const screen = await open();
      expect(screen.doneCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(minutes * MINUTE);
      expect(screen.doneCount()).toBe(1);
    });
  });

  it('바뀐 것이 없으면 계속 보고 있거나 잠깐 떠났다 돌아와도 다시 읽지 않는다', async () => {
    const { open, readSummaries } = openedThenBrowsing();
    await vi.advanceTimersByTimeAsync(4 * MINUTE);
    const screen = await open();
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    screen.leave();
    await vi.advanceTimersByTimeAsync(9 * MINUTE);
    expect((await open()).doneCount()).toBe(0);
    expect(readSummaries).not.toHaveBeenCalled();
  });

  it('버려진 뒤 장애 중에 열다 실패해도, 서버가 살아난 뒤 다시 열면 맞는 값이 보인다', async () => {
    const { changes, open, readSummaries } = openedThenBrowsing();
    (await open()).leave();
    await changes['내가 끝냄']();
    await vi.advanceTimersByTimeAsync(11 * MINUTE);
    readSummaries.mockRejectedValueOnce(new Error('503'));
    await expect(open()).rejects.toThrow('503');
    expect((await open()).doneCount()).toBe(1);
  });

  it('계정이 바뀌어 다시 읽기가 거절되면 보던 값을 두고 되풀이해 읽지 않는다', async () => {
    const { changes, open, readSummaries } = openedThenBrowsing();
    const screen = await open();
    readSummaries.mockRejectedValue(new AccountChangedError());
    await changes['내가 끝냄']();
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(screen.doneCount()).toBe(0);
    expect(readSummaries).toHaveBeenCalledTimes(1);
  });

  it('세션이 이어받은 데이터를 그대로 다시 넘긴다', () => {
    const session = createTaskCacheSession(() => createOnlineOnlyTransport().transport, false);
    session.provideCache(createTaskServerCache);
    closers.push(session.clear);
    session.hydrate(initial);
    expect(session.dehydrate()).toEqual(initial);
  });

  it('다른 계정의 화면에는 앞 계정이 받은 집계를 쓰지 않는다', async () => {
    const { transport } = createOnlineOnlyTransport();
    const session = createTaskCacheSession(() => transport, false);
    session.provideCache(createTaskServerCache);
    closers.push(session.clear);
    session.hydrate(initial);
    const next = session.get('u2');
    await next.preloadSummaries();
    expect(next.summaryView().toArray).toEqual([]);
  });

  it.each([
    { left: '연 적이 없고 6분', minutes: 6, visit: async () => {} },
    { left: '열었다 떠나고 11분', minutes: 11, visit: async (open: Open) => (await open()).leave() },
  ])('$left 뒤에는 버려져서, 바뀐 것이 없어도 다시 열 때 한 번 읽는다', async ({ minutes, visit }) => {
    const { open, readSummaries } = openedThenBrowsing();
    await visit(open);
    await vi.advanceTimersByTimeAsync(minutes * MINUTE);
    expect((await open()).doneCount()).toBe(0);
    expect(readSummaries).toHaveBeenCalledTimes(1);
  });
});
