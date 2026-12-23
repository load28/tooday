import { focusManager, onlineManager, QueryObserver } from '@tanstack/react-query';
import { vi } from 'vitest';
import { emptyInsights } from '@/entities/task/insights.fixture';
import { createTaskServerCache as mainCache } from '@/entities/task-main/server-cache';
import { createTaskServerCache as draftCache } from '@/entities/task-draft/server-cache';
import { createTaskServerCache as newCache } from '@/entities/task/server-cache';

export const VERSIONS = { main: mainCache, draft: draftCache, new: newCache } as any;
export type Version = 'main' | 'draft' | 'new';
const IDS = ['a', 'b', 'c'];
const project = { id: 'p1', name: '앱', color: 'blue' };
const at = (ms: number) => vi.advanceTimersByTimeAsync(ms);
async function until(work: Promise<unknown>, onStuck: () => void) {
  let done = false;
  void work.catch(() => {}).finally(() => {
    done = true;
  });
  for (let i = 0; i < 700 && !done; i++) await at(i < 20 ? 0 : 100);
  if (!done) onStuck();
}

export async function createWorld(version: Version, hydrated: boolean, latency = 20, healthy = true) {
  const server = { seq: 1, latency, healthy, hangUntil: 0 };
  const rows = new Map<string, any>(IDS.map((id) => [id, { id, projectId: 'p1', title: id, date: '2026-09-16', startAt: '09:00', durationMin: 30, status: 'todo', version: 1 }]));
  const changes: any[] = [];
  const history = new Map<number, Map<string, number>>();
  const remember = () => history.set(server.seq, new Map([...rows.values()].map((row) => [row.id, row.version])));
  remember();
  const stats = { stuck: 0, sent: 0, most: 0, afterDispose: 0, backwards: 0, unreportedShown: 0, errorSamples: 0, staleSamples: 0, samples: 0, saves: 0, tight: 0, sentAt: [] as number[] };
  const commit = (id: string) => {
    const row = { ...rows.get(id), version: rows.get(id).version + 1, status: rows.get(id).version % 2 ? 'done' : 'todo' };
    rows.set(id, row);
    server.seq += 1;
    changes.push({ ...row, deleted: false, syncSeq: server.seq });
    remember();
    return row;
  };
  let turn = 0;
  let losesAnswer = false;
  let cache: any;
  let ended = false;

  function connect() {
    let disposed = false;
    const live = new Map<string, number>();
    const aggregate = (key: string, signal: AbortSignal) => {
      if (signal.aborted) return Promise.reject<number>(signal.reason);
      stats.sent++;
      stats.sentAt.push(Date.now());
      if (disposed) stats.afterDispose++;
      const seen = server.seq;
      const { healthy, latency } = server;
      const hang = Date.now() < server.hangUntil;
      const online = onlineManager.isOnline();
      return new Promise<number>((resolve, reject) => {
        live.set(key, (live.get(key) ?? 0) + 1);
        stats.most = Math.max(stats.most, live.get(key) as number);
        let open = true;
        const close = () => {
          if (open) live.set(key, (live.get(key) as number) - 1);
          open = false;
        };
        const end = (work: () => void) => () => {
          close();
          work();
        };
        signal.addEventListener('abort', end(() => reject(signal.reason)));
        if (!online) end(() => reject(new TypeError('Failed to fetch')))();
        else if (hang) setTimeout(end(() => reject(new DOMException('시간 초과', 'TimeoutError'))), 30_000);
        else if (healthy) latency ? setTimeout(end(() => resolve(seen)), latency) : end(() => resolve(seen))();
        else latency ? setTimeout(end(() => reject(new Error('503'))), latency) : end(() => reject(new Error('503')))();
      });
    };
    const transport = {
      snapshot: async (scope: any) => ({ tasks: scope.kind === 'projects' ? [] : [...rows.values()], projects: [project], cursor: server.seq }),
      changes: async ({ cursor }: any) => ({ tasks: changes.filter((change) => change.syncSeq > cursor), projects: [], cursor: server.seq, hasMore: false }),
      update: async ({ id }: any) => {
        await new Promise((resolve) => setTimeout(resolve, 15));
        if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
        const lost = losesAnswer;
        losesAnswer = false;
        const saved = commit(id);
        if (lost) throw new Error('502');
        return { task: saved };
      },
      subscribe: () => () => {},
      summaries: async (signal: AbortSignal) => ({ projects: [{ ...project, totalCount: 9, doneCount: await aggregate('summaries', signal) }] }),
      insights: async (input: any, signal: AbortSignal) => {
        const base = emptyInsights(input);
        return { ...base, summary: { ...base.summary, doneCount: await aggregate(`insights${input.days}`, signal) } };
      },
    };
    cache = VERSIONS[version]('u1', transport, {
      realtime: false,
      initial: hydrated
        ? { userId: 'u1', cursor: server.seq, tasks: [...rows.values()], projects: [project], scopes: [{ kind: 'projects' }], summaries: [{ ...project, totalCount: 9, doneCount: server.seq }] }
        : undefined,
    });
    const instance = cache;
    const held = cache.projectView().subscribeChanges(() => {});
    void cache.preload({ kind: 'projects' }).catch(() => {});
    return async () => {
      held.unsubscribe();
      const done = instance.dispose();
      disposed = true;
      await done;
    };
  }
  let disconnect = connect();

  const shown: Record<string, number> = {};
  const newest: Record<string, number> = {};
  const saw = (key: string, value: number | undefined) => {
    if (value === undefined || value === shown[key]) return;
    const cached = value <= (newest[key] ?? 0);
    newest[key] = Math.max(newest[key] ?? 0, value);
    if (shown[key] !== undefined && value < shown[key]) stats.backwards++;
    shown[key] = value;
    const versions = history.get(value);
    if (cached) return;
    for (const [id, reported] of cache.reportedVersions.get()) if ((versions?.get(id) ?? 0) < reported) stats.unreportedShown++;
  };
  let days = 7;
  let observer: QueryObserver<any> | undefined;
  let leaveInsights = () => {};
  const enterInsights = () => {
    const key = `insights${days}`;
    const current = new QueryObserver<any>(cache.insights.client, cache.insights.options({ today: '2026-09-16', days }));
    observer = current;
    delete shown[key];
    const off = current.subscribe((result) => saw(key, result.data?.summary.doneCount));
    leaveInsights = () => {
      off();
      observer = undefined;
    };
  };
  let summary: any;
  let leaveSummary = () => {};
  const summaryCount = () => (summary ? ([...summary.values()][0]?.doneCount as number | undefined) : undefined);
  const enterSummary = () => {
    delete shown.summaries;
    summary = cache.summaryView();
    const subscription = summary.subscribeChanges(() => saw('summaries', summaryCount()));
    leaveSummary = () => {
      subscription.unsubscribe();
      summary = undefined;
    };
  };
  enterInsights();
  enterSummary();

  const insightsCount = () => observer?.getCurrentResult().data?.summary.doneCount as number | undefined;
  const reportedSeq = () => {
    const reported = [...cache.reportedVersions.get()] as [string, number][];
    let needed = 0;
    for (const [seq, versions] of history) if (reported.every(([id, v]) => (versions.get(id) ?? 0) >= v)) { needed = seq; break; }
    return needed;
  };
  const sample = () => {
    stats.samples++;
    if (observer?.getCurrentResult().status === 'error') stats.errorSamples++;
    const needed = reportedSeq();
    if (observer && (insightsCount() ?? 0) < needed) stats.staleSamples++;
    if (summary && (summaryCount() ?? 0) < needed) stats.staleSamples++;
  };
  const wait = async (ms: number) => {
    for (let i = 0; i < 5; i++) {
      await at(ms / 5);
      sample();
    }
  };
  const save = () => {
    stats.saves++;
    const id = IDS[turn++ % IDS.length] as string;
    void cache.commands.setTaskStatus({ taskId: id, status: rows.get(id).version % 2 ? 'done' : 'todo', task: rows.get(id) }).catch(() => {});
  };
  let hidden = false;
  let offline = false;
  const events: Record<string, () => void | Promise<void>> = {
    save,
    lost: () => {
      losesAnswer = true;
      save();
    },
    remote: () => {
      commit(IDS[turn++ % IDS.length] as string);
      void cache.pull().catch(() => {});
    },
    settle: () => at(0),
    w10: () => wait(10),
    w50: () => wait(50),
    w500: () => wait(500),
    w5000: () => wait(5000),
    w31000: () => wait(31_000),
    fail: () => void (server.healthy = false),
    heal: () => void (server.healthy = true),
    instant: () => void (server.latency = 0),
    slow: () => void (server.latency = 1000),
    hang: () => void (server.hangUntil = Date.now() + 40),
    hide: () => focusManager.setFocused((hidden = !hidden) ? false : true),
    offline: () => onlineManager.setOnline(!(offline = !offline)),
    insights: () => (observer ? leaveInsights() : enterInsights()),
    period: () => {
      const watching = observer !== undefined;
      if (watching) leaveInsights();
      days = days === 7 ? 28 : 7;
      if (watching) enterInsights();
    },
    summary: () => (summary ? leaveSummary() : enterSummary()),
    relogin: async () => {
      const watching = [observer !== undefined, summary !== undefined];
      leaveInsights();
      leaveSummary();
      const ending = disconnect();
      await until(ending, () => stats.stuck++);
      disconnect = connect();
      if (watching[0]) enterInsights();
      if (watching[1]) enterSummary();
    },
  };

  async function finish() {
    Object.assign(server, { healthy: true, hangUntil: 0, latency: 20 });
    focusManager.setFocused(true);
    onlineManager.setOnline(true);
    if (!observer) enterInsights();
    if (!summary) enterSummary();
    await at(20);
    await until(cache.pull(), () => stats.stuck++);
    const from = Date.now();
    let settledMs = -1;
    for (let i = 0; i < 700 && settledMs < 0; i++) {
      if (observer?.getCurrentResult().status === 'error') void observer.refetch();
      await at(100);
      if (insightsCount() === server.seq && summaryCount() === server.seq) settledMs = Date.now() - from;
    }
    events.period?.();
    await at(2000);
    const other = insightsCount();
    const result = { settledMs, insights: insightsCount(), summary: summaryCount(), other, seq: server.seq, ...stats };
    leaveInsights();
    leaveSummary();
    const ending = disconnect();
    await until(ending, () => stats.stuck++);
    await at(11 * 60_000);
    ended = true;
    return { ...result, afterDispose: stats.afterDispose, stuck: stats.stuck };
  }
  const bump = () => {
    commit('a');
    cache.invalidateAggregates();
  };
  return { events, finish, bump, at, server, stats, shown: () => [insightsCount(), summaryCount()], status: () => observer?.getCurrentResult().status, ended: () => ended };
}
