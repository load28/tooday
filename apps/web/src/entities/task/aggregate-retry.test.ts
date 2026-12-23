import { focusManager, onlineManager, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { createOnlineOnlyTransport, project } from '@/entities/task/offline.fixture';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';

const INPUT = { today: '2026-09-16', days: 7 } as const;
const settle = () => vi.advanceTimersByTimeAsync(0);

interface Shown {
  count(): number | undefined;
  status?(): string;
}

const AGGREGATES: { name: string; watch(data: TaskServerCache): Shown }[] = [
  {
    name: '프로젝트 집계',
    watch(data: TaskServerCache) {
      const view = data.summaryView();
      view.subscribeChanges(() => {});
      return { count: () => [...view.values()][0]?.doneCount };
    },
  },
  {
    name: '인사이트',
    watch(data: TaskServerCache) {
      const observer = new QueryObserver(data.insights.client, data.insights.options(INPUT));
      observer.subscribe(() => {});
      return {
        count: () => observer.getCurrentResult().data?.summary.doneCount,
        status: () => observer.getCurrentResult().status,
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

describe.each(AGGREGATES)('$name를 다시 읽다 실패했을 때', ({ watch }) => {
  async function open({ healthy = true } = {}) {
    const { transport } = createOnlineOnlyTransport();
    const server = { healthy, done: 0 };
    const read = vi.fn(async () => {
      if (!server.healthy) throw new Error('503');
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
      await Promise.all([data.commands.setTaskStatus({ taskId: 't1', status: 'done', task: known }), settle()]);
      await settle();
    };
    return { data, server, read, shown, complete };
  }
  const known = {
    id: 't1',
    projectId: 'p1',
    title: '회의',
    date: '2026-09-16',
    startAt: '09:00',
    durationMin: 30,
    status: 'todo',
    version: 1,
  } as const;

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

  it('캐시를 정리하면 다시 읽지 않는다', async () => {
    const { data, server, read, complete } = await open();
    server.healthy = false;
    await complete();
    await data.dispose();
    read.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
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
