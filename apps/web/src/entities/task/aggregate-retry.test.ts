import { focusManager, onlineManager, QueryObserver } from '@tanstack/react-query';
import { APP_ERROR_CODES } from '@tooday/shared';
import { TRPCClientError } from '@trpc/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache, TASK_GC_MS, type TaskServerCache } from '@/entities/task/server-cache';

const ACCOUNT_CHANGED = TRPCClientError.from({
  error: { code: -32009, message: 'x', data: { code: 'CONFLICT', httpStatus: 409, appCode: APP_ERROR_CODES.ACCOUNT_CHANGED } },
} as never);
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

  it('계정이 바뀌어 거절되면 스스로 다시 읽지 않는다 (T297)', async () => {
    const { data, server, read, complete } = await open();
    server.healthy = false;
    server.failure = ACCOUNT_CHANGED;
    read.mockClear();
    await complete();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(read).toHaveBeenCalledTimes(1);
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
