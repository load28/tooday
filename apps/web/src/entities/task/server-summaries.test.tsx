// @vitest-environment jsdom
import { useLiveSuspenseQuery } from '@tanstack/react-db';
import type { TaskChange } from '@tooday/shared';
import { act, Suspense } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { SyncCursorExpiredError } from '@/entities/task/ports';
import { createTaskServerCache, type TaskHydration } from '@/entities/task/server-cache';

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

function openedByServer(hydration: TaskHydration = initial) {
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
  const server = openedByServer();
  const { data, readChanges, finish } = server;
  const otherScreen = data.projectView().subscribeChanges(() => {});
  closers.unshift(async () => otherScreen.unsubscribe());
  return {
    ...server,
    async open() {
      const opening = data.preloadSummaries();
      await vi.advanceTimersByTimeAsync(0);
      await opening;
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
type Change = keyof ReturnType<typeof openedThenBrowsing>['changes'];
const changes = ['내가 끝냄', '다른 기기가 끝냄', '다른 기기가 끝냈고 커서가 만료됨'] as const satisfies readonly Change[];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  vi.useRealTimers();
});

describe('서버가 그려 보낸 프로젝트 집계 (T301)', () => {
  it('첫 HTML과 브라우저의 첫 그림에 그대로 쓰고 다시 읽지 않는다', async () => {
    const { data, readSummaries } = openedByServer({ ...initial, summaries: [{ ...summary, totalCount: 9, doneCount: 4 }] });
    // biome-ignore lint/correctness/noComponentHookFactories: 테스트마다 만든 캐시를 쓰는 일회성 컴포넌트다.
    function View() {
      const { data: rows } = useLiveSuspenseQuery(data.summaryView());
      return <p>{`${rows[0]?.doneCount}/${rows[0]?.totalCount}`}</p>;
    }
    const ui = (
      <Suspense fallback={<p>loading</p>}>
        <View />
      </Suspense>
    );
    const container = document.createElement('div');
    container.innerHTML = renderToString(ui);
    expect(container.textContent).toBe('4/9');
    const shown: Array<string | null> = [];
    const observer = new MutationObserver(() => shown.push(container.textContent));
    observer.observe(container, { childList: true, characterData: true, subtree: true });
    const onRecoverableError = vi.fn();
    const root = hydrateRoot(container, ui, { onRecoverableError });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.textContent).toBe('4/9');
    expect(shown).toEqual([]);
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(readSummaries).not.toHaveBeenCalled();
    observer.disconnect();
    await act(async () => root.unmount());
  });

  it.each(changes)('화면을 처음 열기 전의 변경도 센다: %s', async (change) => {
    const { changes, open } = openedThenBrowsing();
    await changes[change]();
    expect((await open()).doneCount()).toBe(1);
  });

  describe.each(changes)('화면을 떠난 사이: %s', (change) => {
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

  it('버려진 뒤에 다시 열면 바뀐 것이 없어도 서버에서 한 번 읽는다', async () => {
    const { open, readSummaries } = openedThenBrowsing();
    (await open()).leave();
    await vi.advanceTimersByTimeAsync(11 * MINUTE);
    expect((await open()).doneCount()).toBe(0);
    expect(readSummaries).toHaveBeenCalledTimes(1);
  });
});
