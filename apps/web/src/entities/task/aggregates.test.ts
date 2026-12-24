import { focusManager, onlineManager, QueryObserver } from '@tanstack/react-query';
import type { Task, TaskScope } from '@tooday/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import type { TaskServerCache } from '@/entities/task/server-cache';
import { deferred, make, project, seed, server, task, week } from '@/entities/task/server-cache.fixture';

it('업무 액션과 원격 델타가 집계 DB 구독을 함께 갱신한다', async () => {
  const remote = server();
  remote.transport.summaries = vi.fn(async () => ({
    projects: [{ ...project, totalCount: 100, doneCount: remote.rows.get('t1')?.status === 'done' ? 21 : 20 }],
  }));
  const data = make(remote.transport);
  await Promise.all([data.preload(week), data.preloadSummaries()]);
  const view = data.summaryView();
  const subscription = view.subscribeChanges(() => {});
  try {
    expect([...view.values()][0]?.doneCount).toBe(20);
    await data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
    await vi.waitFor(() => expect([...view.values()][0]?.doneCount).toBe(21));
    remote.change({ status: 'todo' });
    await data.pull();
    await vi.waitFor(() => expect([...view.values()][0]?.doneCount).toBe(20));
    expect([...view.values()][0]?.totalCount).toBe(100);
  } finally {
    subscription.unsubscribe();
  }
});

it('세션을 끝내면 집계가 걸어 둔 창 복귀·재연결 구독을 남기지 않는다 (T290)', async () => {
  const data = make(server().transport);
  expect([focusManager.hasListeners(), onlineManager.hasListeners()]).toEqual([true, true]);
  await data.dispose();
  expect([focusManager.hasListeners(), onlineManager.hasListeners()]).toEqual([false, false]);
});

it('세션을 끝내면 받는 중이던 집계 요청을 바로 끊는다 (T290)', async () => {
  const remote = server();
  const signals: AbortSignal[] = [];
  const unanswered = (signal: AbortSignal) => {
    signals.push(signal);
    return new Promise<never>(() => {});
  };
  remote.transport.summaries = unanswered;
  remote.transport.insights = (_input, signal) => unanswered(signal);
  const data = make(remote.transport);
  void data.preloadSummaries().catch(() => {});
  void data.insights.client.prefetchQuery(data.insights.options({ today: '2026-09-16', days: 28 }));
  await vi.waitFor(() => expect(signals.map(({ aborted }) => aborted)).toEqual([false, false]));
  void data.dispose();
  expect(signals.map(({ aborted }) => aborted)).toEqual([true, true]);
});

it('세션을 끝내는 동안 화면의 집계를 SSR로 받은 값으로 되돌리지 않는다 (T290)', async () => {
  const remote = server();
  remote.transport.summaries = async () => ({ projects: [{ ...project, totalCount: 1, doneCount: 1 }] });
  const data = make(remote.transport, { initial: { ...seed, summaries: [{ ...project, totalCount: 1, doneCount: 0 }] } });
  await data.preloadSummaries();
  const view = data.summaryView();
  const shown: number[] = [];
  const subscription = view.subscribeChanges(() => {
    for (const { doneCount } of view.values()) shown.push(doneCount);
  });
  await data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
  await vi.waitFor(() => expect(shown).toEqual([1]));
  await data.dispose();
  expect(shown).toEqual([1]);
  subscription.unsubscribe();
});

describe('프로젝트 집계', () => {
  function countingSummaries(remote: ReturnType<typeof server>) {
    const summaries = vi.fn(async () => ({
      projects: [{ ...project, totalCount: 1, doneCount: remote.rows.get(task.id)?.status === 'done' ? 1 : 0 }],
    }));
    remote.transport.summaries = summaries;
    return summaries;
  }

  function watchSummaries(data: TaskServerCache) {
    const view = data.summaryView();
    const subscription = view.subscribeChanges(() => {});
    return { view, unsubscribe: () => subscription.unsubscribe() };
  }

  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('SSR로 받은 집계는 브라우저에서 다시 부르지 않는다', async () => {
    const remote = server();
    const summaries = countingSummaries(remote);
    const ssr = make(remote.transport);
    await Promise.all([ssr.preload({ kind: 'projects' }), ssr.preloadSummaries()]);
    const initial = ssr.dehydrate();
    summaries.mockClear();
    const browser = make(remote.transport, { initial });
    const { view, unsubscribe } = watchSummaries(browser);
    try {
      await browser.preloadSummaries();
      await settled();
      expect([...view.values()][0]?.doneCount).toBe(0);
      expect(summaries).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it('바뀐 것이 없으면 창으로 돌아오거나 네트워크가 다시 붙어도 집계를 다시 부르지 않는다', async () => {
    const remote = server();
    const summaries = countingSummaries(remote);
    const data = make(remote.transport);
    await Promise.all([data.preload({ kind: 'projects' }), data.preloadSummaries()]);
    const { unsubscribe } = watchSummaries(data);
    try {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
      await settled();
      expect(summaries).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
      focusManager.setFocused(undefined);
      onlineManager.setOnline(true);
    }
  });

  it('내가 만든 프로젝트가 델타로 돌아오면 생성이 다시 부른 집계를 또 부르지 않고, 그 뒤 다른 기기의 변경은 다시 부른다', async () => {
    const remote = server();
    const summaries = countingSummaries(remote);
    const data = make(remote.transport);
    await Promise.all([data.preload({ kind: 'projects' }), data.preloadSummaries()]);
    const { unsubscribe } = watchSummaries(data);
    try {
      const created = await data.commands.createProject({ id: 'p2', name: '새 프로젝트', color: 'mint' });
      await vi.waitFor(() => expect(summaries).toHaveBeenCalledTimes(2));
      remote.transport.changes = vi.fn(async () => ({
        tasks: [],
        projects: [{ ...created, syncSeq: 2, deleted: false }],
        cursor: 2,
        hasMore: false,
      }));
      await data.pull();
      await settled();
      expect(summaries).toHaveBeenCalledTimes(2);
      remote.transport.changes = vi.fn(async () => ({
        tasks: [],
        projects: [{ ...created, name: '다른 기기의 이름', syncSeq: 3, deleted: false }],
        cursor: 3,
        hasMore: false,
      }));
      await data.pull();
      await vi.waitFor(() => expect(summaries).toHaveBeenCalledTimes(3));
    } finally {
      unsubscribe();
    }
  });

  it.each([
    { order: '뒤', otherSeq: 4 },
    { order: '앞', otherSeq: 2 },
  ])('한 델타에서 다른 기기의 변경이 내 프로젝트의 $order 쪽에 와도 다시 부른다 (T290)', async ({ otherSeq }) => {
    const remote = server();
    const summaries = countingSummaries(remote);
    vi.mocked(remote.transport.createProject).mockImplementation(async (input) => ({ project: input, syncSeq: 3 }));
    const data = make(remote.transport);
    await Promise.all([data.preload({ kind: 'projects' }), data.preloadSummaries()]);
    const { unsubscribe } = watchSummaries(data);
    try {
      const created = await data.commands.createProject({ id: 'p2', name: '새 프로젝트', color: 'mint' });
      await vi.waitFor(() => expect(summaries).toHaveBeenCalledTimes(2));
      const mine = { ...created, syncSeq: 3, deleted: false };
      const other = { ...project, name: '다른 기기의 이름', syncSeq: otherSeq, deleted: false };
      vi.mocked(remote.transport.changes).mockResolvedValueOnce({
        tasks: [],
        projects: [mine, other].sort((a, b) => a.syncSeq - b.syncSeq),
        cursor: 4,
        hasMore: false,
      });
      await data.pull();
      await vi.waitFor(() => expect(summaries).toHaveBeenCalledTimes(3));
    } finally {
      unsubscribe();
    }
  });

  it('프로젝트 원본보다 먼저 집계를 부르면 원본 커서가 생긴 뒤에 읽는다', async () => {
    const remote = server();
    countingSummaries(remote);
    const snapshotGate = deferred<void>();
    const snapshot = remote.transport.snapshot;
    remote.transport.snapshot = vi.fn(async (scope, signal) => {
      await snapshotGate.promise;
      return snapshot(scope, signal);
    });
    const data = make(remote.transport);
    const { view, unsubscribe } = watchSummaries(data);
    try {
      const loading = Promise.all([data.preload({ kind: 'projects' }), data.preloadSummaries()]);
      await settled();
      remote.change({ status: 'done' });
      snapshotGate.resolve();
      await loading;
      await data.pull();
      await vi.waitFor(() => expect([...view.values()][0]?.doneCount).toBe(1));
    } finally {
      unsubscribe();
    }
  });

  it('집계를 처음 불러오는 중에 원격 변경이 반영되면 변경 뒤 결과를 보여 준다', async () => {
    const remote = server();
    const summaries = countingSummaries(remote);
    const stale = deferred<void>();
    const latest = summaries.getMockImplementation();
    summaries.mockImplementationOnce(async () => {
      const before = await latest?.();
      await stale.promise;
      return before ?? { projects: [] };
    });
    const data = make(remote.transport);
    await data.preload({ kind: 'projects' });
    const { view, unsubscribe } = watchSummaries(data);
    try {
      const loading = data.preloadSummaries();
      await vi.waitFor(() => expect(summaries).toHaveBeenCalledTimes(1));
      remote.change({ status: 'done' });
      await data.pull();
      stale.resolve();
      await loading;
      await vi.waitFor(() => expect([...view.values()][0]?.doneCount).toBe(1));
      expect(summaries).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
    }
  });
});

describe('패턴 인사이트 집계', () => {
  const overdue: Task = { ...task, id: 'old', title: '밀린 일', date: '2026-08-01', version: 1 };
  const input = { today: '2026-09-16', days: 28 } as const;

  const unsubscribes: Array<() => void> = [];
  afterEach(() => {
    for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
  });

  /** 보고 있는 화면처럼 인사이트를 구독한다. 비활성 Query는 무효화돼도 다시 불러오지 않는다. */
  function watch(data: TaskServerCache) {
    const observer = new QueryObserver(data.insights.client, data.insights.options(input));
    const unsubscribe = observer.subscribe(() => {});
    unsubscribes.push(unsubscribe);
    return observer;
  }

  it('입력(today, days)을 그대로 서버에 보내고 입력별로 캐시한다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.insights.client.fetchQuery(data.insights.options(input));
    await data.insights.client.fetchQuery(data.insights.options(input));
    await data.insights.client.fetchQuery(data.insights.options({ ...input, days: 7 }));
    expect(remote.transport.insights).toHaveBeenCalledTimes(2);
    expect(remote.transport.insights).toHaveBeenNthCalledWith(1, input, expect.any(AbortSignal));
    expect(remote.transport.insights).toHaveBeenNthCalledWith(2, { ...input, days: 7 }, expect.any(AbortSignal));
  });

  it('바뀐 것이 없으면 화면에 다시 들어오거나 창으로 돌아와도 인사이트를 다시 부르지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    const first = watch(data);
    await vi.waitFor(() => expect(first.getCurrentResult().isSuccess).toBe(true));
    unsubscribes.splice(-1)[0]?.();
    watch(data);
    try {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(data.insights.client.isFetching()).toBe(0);
      expect(remote.transport.insights).toHaveBeenCalledTimes(1);
    } finally {
      focusManager.setFocused(undefined);
    }
  });

  it('보지 않는 동안 원격 변경이 반영됐으면 화면에 다시 들어올 때 인사이트를 다시 불러온다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    const first = watch(data);
    await vi.waitFor(() => expect(first.getCurrentResult().isSuccess).toBe(true));
    unsubscribes.splice(-1)[0]?.();
    remote.change({ status: 'done' });
    await data.pull();
    expect(remote.transport.insights).toHaveBeenCalledTimes(1);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('보고 있는 인사이트를 처음 불러오는 중에 원격 변경이 반영되면 변경 뒤 결과를 보여 준다', async () => {
    const remote = server();
    const stale = deferred<typeof EMPTY_INSIGHTS>();
    const latest = { ...EMPTY_INSIGHTS, insufficient: false };
    remote.transport.insights = vi
      .fn()
      .mockImplementationOnce(() => stale.promise)
      .mockImplementation(async () => latest);
    const data = make(remote.transport);
    await data.preload(week);
    const observer = watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    remote.change({ status: 'done' });
    await data.pull();
    stale.resolve(EMPTY_INSIGHTS);
    await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));
    expect(observer.getCurrentResult().data).toBe(latest);
  });

  it('보지 않는 인사이트를 처음 불러오는 중에 원격 변경이 반영되면 화면에 들어올 때 다시 불러온다', async () => {
    const remote = server();
    const stale = deferred<typeof EMPTY_INSIGHTS>();
    const latest = { ...EMPTY_INSIGHTS, insufficient: false };
    remote.transport.insights = vi
      .fn()
      .mockImplementationOnce(() => stale.promise)
      .mockImplementation(async () => latest);
    const data = make(remote.transport);
    await data.preload(week);
    void data.insights.client.prefetchQuery(data.insights.options(input));
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    remote.change({ status: 'done' });
    await data.pull();
    stale.resolve(EMPTY_INSIGHTS);
    await vi.waitFor(() => expect(data.insights.client.isFetching()).toBe(0));
    const observer = watch(data);
    await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));
    expect(observer.getCurrentResult().data).toBe(latest);
  });

  it('업무 액션이 끝나면 보고 있는 인사이트를 다시 불러온다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    await data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('다른 기기의 변경(델타)이 반영되면 인사이트를 다시 불러온다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    await data.pull(); // 변경 없음 — 다시 불러오지 않는다
    expect(remote.transport.insights).toHaveBeenCalledTimes(1);
    remote.change({ status: 'done' });
    await data.pull();
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('인사이트를 다시 부르게 한 변경은 다음 델타에서 다시 세지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    remote.change({ status: 'done' });
    await data.pull();
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
    await data.pull();
    await new Promise((resolve) => setTimeout(resolve));
    expect(remote.transport.changes).toHaveBeenCalledTimes(2);
    expect(remote.transport.insights).toHaveBeenCalledTimes(2);
  });

  it('내 업무 액션이 델타로 돌아오면 액션이 이미 다시 부른 인사이트를 또 부르지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    await data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
    await data.pull();
    expect(remote.transport.changes).toHaveLastResolvedWith(
      expect.objectContaining({ tasks: [expect.objectContaining({ id: 't1', version: 2 })] }),
    );
    expect(remote.transport.insights).toHaveBeenCalledTimes(2);
  });

  it.each([
    { order: '뒤', otherSeq: 4 },
    { order: '앞', otherSeq: 2 },
  ])('한 델타에서 다른 기기의 변경이 내 변경의 $order 쪽에 와도 다시 불러온다 (T290)', async ({ otherSeq }) => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    await data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
    const mine = { ...task, status: 'done' as const, version: 2, syncSeq: 3, deleted: false };
    const other = { ...overdue, title: '다른 기기의 제목', version: 2, syncSeq: otherSeq, deleted: false };
    vi.mocked(remote.transport.changes).mockResolvedValueOnce({
      tasks: [mine, other].sort((a, b) => a.syncSeq - b.syncSeq),
      projects: [],
      cursor: 4,
      hasMore: false,
    });
    await data.pull();
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(3));
  });

  function holdAnswers(remote: ReturnType<typeof server>) {
    const answer = deferred<void>();
    const save = vi.mocked(remote.transport.update);
    remote.transport.update = async (request, signal) => {
      const saved = await save(request, signal);
      await answer.promise;
      return saved;
    };
    return { save, release: () => answer.resolve() };
  }

  it('저장의 답보다 델타가 먼저 와도, 답이 온 뒤에 인사이트를 다시 불러온다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    const { save, release } = holdAnswers(remote);
    const saving = data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const pulling = data.pull();
    await vi.waitFor(() => expect(data.reportedVersions.get().get('t1')).toBe(2));
    vi.mocked(remote.transport.insights).mockClear();
    release();
    await Promise.all([saving, pulling]);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalled());
  });

  it('저장의 답이 다른 기기의 더 새로운 변경보다 늦게 와도 알린 버전을 낮추지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    const { save, release } = holdAnswers(remote);
    const saving = data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    remote.change({ title: '다른 기기의 제목' });
    const pulling = data.pull();
    await vi.waitFor(() => expect(data.reportedVersions.get().get('t1')).toBe(3));
    release();
    await Promise.all([saving, pulling]);
    expect(data.reportedVersions.get().get('t1')).toBe(3);
  });

  it('내 저장보다 먼저 읽은 델타가 저장의 답보다 늦게 와도 알린 버전을 낮추지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    remote.change({ title: '다른 기기의 제목' });
    const arrival = deferred<void>();
    const readDelta = vi.mocked(remote.transport.changes);
    remote.transport.changes = async (request, signal) => {
      const delta = await readDelta(request, signal);
      await arrival.promise;
      return delta;
    };
    const pulling = data.pull();
    await vi.waitFor(() => expect(readDelta).toHaveBeenCalledTimes(1));
    await data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
    expect(data.reportedVersions.get().get('t1')).toBe(3);
    arrival.resolve();
    await pulling;
    expect(data.reportedVersions.get().get('t1')).toBe(3);
  });

  it('내가 지운 업무가 델타로 돌아오면 인사이트를 다시 불러오지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    await data.commands.deleteTask({ taskId: 't1' });
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
    await data.pull();
    expect(remote.transport.changes).toHaveLastResolvedWith(
      expect.objectContaining({ tasks: [expect.objectContaining({ id: 't1', deleted: true })] }),
    );
    expect(remote.transport.insights).toHaveBeenCalledTimes(2);
  });

  it('화면 범위 밖 업무가 다른 기기에서 바뀌어도 인사이트를 다시 불러온다', async () => {
    const remote = server();
    remote.rows.set(overdue.id, { ...overdue, syncSeq: 1, deleted: false });
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    await remote.transport.update({ id: overdue.id, patch: { title: '다른 기기의 제목' } }, new AbortController().signal);
    await data.pull();
    expect(data.tasks.has(overdue.id)).toBe(false);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('여러 페이지로 이어받아도 인사이트는 끝나고 한 번만 다시 불러온다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    vi.mocked(remote.transport.changes)
      .mockResolvedValueOnce({
        tasks: [{ ...task, status: 'done', version: 2, syncSeq: 2, deleted: false }],
        projects: [],
        cursor: 2,
        hasMore: true,
      })
      .mockResolvedValueOnce({
        tasks: [{ ...task, id: 't2', syncSeq: 3, deleted: false }],
        projects: [],
        cursor: 3,
        hasMore: true,
      })
      .mockResolvedValueOnce({ tasks: [], projects: [], cursor: 4, hasMore: false });

    await data.pull();

    expect(remote.transport.changes).toHaveBeenCalledTimes(3);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('이어받다 중간 페이지가 실패해도 이미 반영한 변경으로 인사이트를 다시 불러온다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    const failure = new Error('network');
    vi.mocked(remote.transport.changes)
      .mockResolvedValueOnce({
        tasks: [{ ...task, status: 'done', version: 2, syncSeq: 2, deleted: false }],
        projects: [],
        cursor: 2,
        hasMore: true,
      })
      .mockRejectedValueOnce(failure);

    await expect(data.pull()).rejects.toBe(failure);

    expect(data.tasks.get(task.id)?.status).toBe('done');
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('델타를 반영하다 실패해도 인사이트를 다시 불러오고, 같은 델타를 다시 받으면 반영만 한다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    remote.change({ status: 'done' });
    const failure = new Error('반영 실패');
    const unreadable = {
      ...project,
      syncSeq: 0,
      deleted: false,
      get name(): string {
        throw failure;
      },
    };
    const readDelta = remote.transport.changes;
    remote.transport.changes = async (request, signal) => ({
      ...(await readDelta(request, signal)),
      projects: [unreadable],
    });

    await expect(data.pull()).rejects.toBe(failure);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
    expect(data.reportedVersions.get().get('t1')).toBe(2);

    remote.transport.changes = readDelta;
    await data.pull();
    await new Promise((resolve) => setTimeout(resolve));
    expect(readDelta).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 1 }), expect.any(AbortSignal));
    expect(data.tasks.get('t1')?.status).toBe('done');
    expect(remote.transport.insights).toHaveBeenCalledTimes(2);
  });

  it('델타에 프로젝트 변경이 있으면 인사이트를 다시 불러온다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    remote.transport.changes = vi.fn(async () => ({
      tasks: [],
      projects: [{ ...project, name: '다른 기기의 이름', syncSeq: 2, deleted: false }],
      cursor: 2,
      hasMore: false,
    }));
    await data.pull();
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('다른 범위를 먼저 불러온 뒤 같은 원격 변경이 델타로 오면 인사이트를 다시 불러온다', async () => {
    const remote = server();
    const nextWeek: TaskScope = { kind: 'range', from: '2026-09-21', to: '2026-09-27' };
    const later: Task = { ...task, id: 'later', date: '2026-09-22', version: 1 };
    remote.rows.set(later.id, { ...later, syncSeq: 1, deleted: false });
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    await remote.transport.update({ id: later.id, patch: { status: 'done' } }, new AbortController().signal);
    await data.preload(nextWeek);
    expect(data.tasks.get(later.id)?.status).toBe('done');
    await data.pull();
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('인사이트가 준 범위 밖 업무의 액션이 실패하면 그 버전의 델타로 인사이트를 다시 불러온다', async () => {
    const remote = server();
    remote.rows.set(overdue.id, { ...overdue, syncSeq: 1, deleted: false });
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    await remote.transport.update({ id: overdue.id, patch: { title: '다른 기기의 제목' } }, new AbortController().signal);
    remote.transport.update = vi.fn(async () => {
      throw new Error('offline');
    });
    await expect(
      data.commands.setTaskStatus({
        taskId: overdue.id,
        status: 'done',
        task: { ...overdue, title: '다른 기기의 제목', version: 2 },
      }),
    ).rejects.toThrow('offline');
    await data.pull();
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('화면 범위 밖의 밀린 일도 서버가 준 행으로 오늘로 옮기고, 끝나면 범위 밖 행은 정리한다', async () => {
    const remote = server();
    remote.rows.set(overdue.id, { ...overdue, syncSeq: 1, deleted: false });
    const data = make(remote.transport);
    await data.preload(week);
    expect(data.tasks.has('old')).toBe(false);

    await data.commands.moveTaskToDate({ taskId: 'old', date: '2026-09-16', task: overdue });
    expect(remote.transport.update).toHaveBeenCalledWith({ id: 'old', patch: { date: '2026-09-16' } }, expect.any(AbortSignal));
    expect(data.tasks.get('old')).toMatchObject({ date: '2026-09-16', version: 2 }); // 이번 주 범위로 들어왔으니 유지

    await data.commands.setTaskStatus({ taskId: 'old', status: 'done', task: { ...overdue, date: '2026-09-16', version: 2 } });
    expect(remote.rows.get('old')?.status).toBe('done');
  });

  it('범위 밖 행으로 완료 처리하면 서버에 반영하고 로컬에는 남기지 않는다', async () => {
    const remote = server();
    remote.rows.set(overdue.id, { ...overdue, syncSeq: 1, deleted: false });
    const data = make(remote.transport);
    await data.preload(week);
    await data.commands.setTaskStatus({ taskId: 'old', status: 'done', task: overdue });
    expect(remote.rows.get('old')?.status).toBe('done');
    await vi.waitFor(() => expect(data.tasks.has('old')).toBe(false));
  });
});
