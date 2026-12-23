import { focusManager, onlineManager, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { AccountChangedError } from '@/entities/task/ports';
import { createTaskServerCache, TASK_GC_MS, type TaskServerCache } from '@/entities/task/server-cache';

const INPUT = { today: '2026-09-16', days: 7 } as const;
const settle = () => vi.advanceTimersByTimeAsync(0);

interface Shown {
  count(): number | undefined;
  status?(): string;
  leave(): void;
}

const AGGREGATES: { name: string; watch(data: TaskServerCache): Shown }[] = [
  {
    name: '프로젝트 집계',
    watch(data: TaskServerCache) {
      const view = data.summaryView();
      const subscription = view.subscribeChanges(() => {});
      return { count: () => [...view.values()][0]?.doneCount, leave: () => subscription.unsubscribe() };
    },
  },
  {
    name: '인사이트',
    watch(data: TaskServerCache) {
      const observer = new QueryObserver(data.insights.client, data.insights.options(INPUT));
      const leave = observer.subscribe(() => {});
      return {
        count: () => observer.getCurrentResult().data?.summary.doneCount,
        status: () => observer.getCurrentResult().status,
        leave,
      };
    },
  },
];

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
});
afterEach(() => {
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each(AGGREGATES)('다시 읽다 실패한 $name', ({ watch }) => {
  async function open({ healthy = true } = {}) {
    const { transport } = createOnlineOnlyTransport();
    const server = { healthy, done: 0, failure: new Error('503') };
    const read = vi.fn(async () => {
      if (!server.healthy) throw server.failure;
      return server.done;
    });
    transport.summaries = async () => ({ projects: [{ ...project, totalCount: 9, doneCount: await read() }] });
    transport.insights = async () => ({ ...EMPTY_INSIGHTS, summary: { ...EMPTY_INSIGHTS.summary, doneCount: await read() } });
    const data = createTaskServerCache('u1', transport, { realtime: false });
    void data.preload({ kind: 'projects' });
    await settle();
    const shown = watch(data);
    await settle();
    const complete = async () => {
      server.done += 1;
      await Promise.all([data.commands.setTaskStatus({ taskId: 't1', status: 'done', task }), settle()]);
      await settle();
    };
    return { data, server, read, shown, complete };
  }

  it('보던 값을 둔 채 다시 읽어, 서버가 살아나면 새 값이 된다', async () => {
    const { data, server, shown, complete } = await open();
    expect(shown.count()).toBe(0);
    server.healthy = false;
    await complete();
    expect(shown.count()).toBe(0);
    if (shown.status) expect(shown.status()).toBe('success');
    server.healthy = true;
    await vi.advanceTimersByTimeAsync(1500);
    expect(shown.count()).toBe(1);
    await data.dispose();
  });

  it('0부터 상한(3초에서 두 배씩 30초까지) 사이의 무작위 시간마다 다시 읽고, 성공하면 더 읽지 않는다', async () => {
    const { data, server, read, complete } = await open();
    server.healthy = false;
    await complete();
    for (const delayMs of [1500, 3000, 6000, 12_000, 15_000, 15_000]) {
      read.mockClear();
      await vi.advanceTimersByTimeAsync(delayMs - 1);
      expect(read).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(read).toHaveBeenCalledTimes(1);
    }
    server.healthy = true;
    await vi.advanceTimersByTimeAsync(15_000);
    read.mockClear();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(read).not.toHaveBeenCalled();
    await data.dispose();
  });

  it('계정이 바뀌어 거절되면 스스로 다시 읽지 않고, 값은 남지만 인사이트의 상태는 오류가 된다 (T297)', async () => {
    const { data, server, read, shown, complete } = await open();
    server.healthy = false;
    server.failure = new AccountChangedError();
    read.mockClear();
    await complete();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(read).toHaveBeenCalledTimes(1);
    expect(shown.count()).toBe(0);
    if (shown.status) expect(shown.status()).toBe('error');
    await data.dispose();
  });

  it.each([
    { away: '화면이 가려진', setHere: (here: boolean) => focusManager.setFocused(here) },
    { away: '연결이 끊긴', setHere: (here: boolean) => onlineManager.setOnline(here) },
  ])('$away 동안은 다시 읽지 않고, 돌아오면 이어 읽는다', async ({ setHere }) => {
    const { data, server, read, shown, complete } = await open();
    server.healthy = false;
    await complete();
    setHere(false);
    server.healthy = true;
    read.mockClear();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(read).not.toHaveBeenCalled();
    setHere(true);
    await settle();
    expect(shown.count()).toBe(1);
    await data.dispose();
  });

  it('화면을 떠나면 늦어도 조회가 정리되는 5분 뒤부터는 다시 읽지 않는다', async () => {
    const { data, server, read, shown, complete } = await open();
    server.healthy = false;
    await complete();
    shown.leave();
    await vi.advanceTimersByTimeAsync(TASK_GC_MS);
    read.mockClear();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(read).not.toHaveBeenCalled();
    await data.dispose();
  });

  it.each([
    { when: '보고 있을 때', leaveFirst: false },
    { when: '화면을 떠난 뒤', leaveFirst: true },
  ])('$when 캐시를 정리하면 바로 멈춘다', async ({ leaveFirst }) => {
    const { data, server, read, shown, complete } = await open();
    server.healthy = false;
    await complete();
    if (leaveFirst) shown.leave();
    await data.dispose();
    read.mockClear();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(read).not.toHaveBeenCalled();
  });

  it('처음 읽기는 실패해도 저절로 다시 읽지 않는다', async () => {
    const { data, read, shown } = await open({ healthy: false });
    expect(read).toHaveBeenCalledTimes(1);
    if (shown.status) expect(shown.status()).toBe('error');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(1);
    await data.dispose();
  });
});

describe.each(AGGREGATES)('읽는 중에 저장이 이어지는 $name (T298)', ({ watch }) => {
  async function open({ stopsWhenAborted = true } = {}) {
    const { transport } = createOnlineOnlyTransport();
    const server = { done: 0 };
    const answers: { succeed(): void; fail(error?: Error): void; signal: AbortSignal }[] = [];
    const read = vi.fn((signal: AbortSignal) => {
      const seen = server.done;
      return new Promise<number>((resolve, reject) => {
        answers.push({ succeed: () => resolve(seen), fail: (error = new Error('503')) => reject(error), signal });
        if (stopsWhenAborted) signal.addEventListener('abort', () => reject(signal.reason));
      });
    });
    transport.summaries = async (signal) => ({ projects: [{ ...project, totalCount: 9, doneCount: await read(signal) }] });
    transport.insights = async (_input, signal) => ({
      ...EMPTY_INSIGHTS,
      summary: { ...EMPTY_INSIGHTS.summary, doneCount: await read(signal) },
    });
    const data = createTaskServerCache('u1', transport, { realtime: false });
    void data.preload({ kind: 'projects' });
    await settle();
    const shown = watch(data);
    await settle();
    const save = async () => {
      server.done += 1;
      await Promise.all([data.commands.setTaskStatus({ taskId: 't1', status: 'done', task }), settle()]);
      await settle();
    };
    const answer = async (how: 'succeed' | 'fail' = 'succeed') => {
      answers.at(-1)?.[how]();
      await settle();
    };
    await answer();
    read.mockClear();
    return { data, read, shown, save, answer, answers };
  }

  it('저장이 몇 번이든 한 번에 하나만 읽고, 끝난 뒤 한 번만 더 읽어 마지막 저장까지 보여 준다', async () => {
    const { data, read, shown, save, answer, answers } = await open();
    for (let i = 0; i < 5; i++) await save();
    expect(read).toHaveBeenCalledTimes(1);
    expect(answers.at(-1)?.signal.aborted).toBe(false);
    await answer();
    expect(read).toHaveBeenCalledTimes(2);
    expect(shown.count()).toBe(0);
    await answer();
    expect(shown.count()).toBe(5);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(2);
    await data.dispose();
  });

  it('읽기가 끝난 뒤의 저장은 바로 새로 읽는다', async () => {
    const { data, read, shown, save, answer } = await open();
    for (const count of [1, 2]) {
      await save();
      expect(read).toHaveBeenCalledTimes(count);
      await answer();
      expect(shown.count()).toBe(count);
    }
    await data.dispose();
  });

  it('실패해 다시 읽기를 기다리는 동안의 저장은 기다리지 않고 바로 읽는다', async () => {
    const { data, read, shown, save, answer } = await open();
    await save();
    await answer('fail');
    expect(read).toHaveBeenCalledTimes(1);
    await save();
    expect(read).toHaveBeenCalledTimes(2);
    await answer();
    expect(shown.count()).toBe(2);
    await data.dispose();
  });

  it('읽는 중에 저장이 끝났으면 그 읽기가 실패해도 간격을 기다리지 않고 한 번 더 읽는다', async () => {
    const { data, read, shown, save, answer } = await open();
    await save();
    await save();
    await answer('fail');
    expect(read).toHaveBeenCalledTimes(2);
    await answer();
    expect(shown.count()).toBe(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(2);
    await data.dispose();
  });

  it('계정이 바뀌어 거절된 읽기에 미룬 것이 있으면 한 번만 더 읽고, 또 거절되면 멈춘다', async () => {
    const { data, read, shown, save, answers } = await open();
    const refuse = async () => {
      answers.at(-1)?.fail(new AccountChangedError());
      await settle();
    };
    await save();
    await save();
    await refuse();
    expect(read).toHaveBeenCalledTimes(2);
    await refuse();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(read).toHaveBeenCalledTimes(2);
    expect(shown.count()).toBe(0);
    if (shown.status) expect(shown.status()).toBe('error');
    await data.dispose();
  });

  it('여러 번 실패하던 중이라도 읽는 중에 저장하면, 그 뒤의 간격은 처음부터 다시 센다', async () => {
    const { data, read, shown, save, answer } = await open();
    await save();
    await answer('fail');
    for (const delayMs of [1500, 3000, 6000]) {
      await vi.advanceTimersByTimeAsync(delayMs);
      if (delayMs < 6000) await answer('fail');
    }
    expect(read).toHaveBeenCalledTimes(4);
    await save();
    await answer('fail');
    await answer('fail');
    expect(read).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(1500);
    expect(read).toHaveBeenCalledTimes(6);
    await answer();
    expect(shown.count()).toBe(2);
    await data.dispose();
  });

  it('읽는 중에 화면을 떠났다 돌아와도 마지막 저장까지 보여 준다', async () => {
    const { data, shown, save, answers } = await open();
    await save();
    await save();
    shown.leave();
    await settle();
    const back = watch(data);
    await settle();
    await save();
    for (let answered = 0; answered < answers.length; answered++) {
      answers[answered]?.succeed();
      await settle();
    }
    expect(back.count()).toBe(3);
    await data.dispose();
  });

  it('떠난 읽기가 끊기지 않고 남아 있어도, 돌아온 화면은 뒤의 저장을 바로 읽는다', async () => {
    const { data, read, shown, save, answer } = await open({ stopsWhenAborted: false });
    await save();
    shown.leave();
    await settle();
    const back = watch(data);
    await settle();
    await answer();
    read.mockClear();
    await save();
    expect(read).toHaveBeenCalledTimes(1);
    await answer();
    expect(back.count()).toBe(2);
    await data.dispose();
  });

  it('화면을 떠나면 나가 있는 요청을 끊는다. 인사이트는 바로, 프로젝트 집계는 조회가 정리되는 5분 뒤다', async () => {
    const { data, shown, save, answers } = await open({ stopsWhenAborted: false });
    await save();
    const request = answers.at(-1);
    expect(request?.signal.aborted).toBe(false);
    shown.leave();
    await settle();
    if (shown.status) expect(request?.signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(TASK_GC_MS + 1000);
    expect(request?.signal.aborted).toBe(true);
    await data.dispose();
  });

  it.each([{ how: 'succeed' }, { how: 'fail' }] as const)(
    '읽는 중에 저장하고 세션을 끝내면, 그 읽기가 끝나도($how) 더 읽지 않는다',
    async ({ how }) => {
      const { data, read, save, answer } = await open({ stopsWhenAborted: false });
      await save();
      await save();
      read.mockClear();
      const ending = data.dispose();
      await answer(how);
      await ending;
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(read).not.toHaveBeenCalled();
    },
  );
});
