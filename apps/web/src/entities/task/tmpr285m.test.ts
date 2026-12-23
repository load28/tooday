import { QueryObserver } from '@tanstack/react-query';
import type { SyncChangesResponse, Task, TaskChange } from '@tooday/shared';
import { afterEach, beforeEach, it, vi } from 'vitest';
import { emptyInsights } from '@/entities/task/insights.fixture';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { SyncCursorExpiredError } from '@/entities/task/ports';
import { createTaskServerCache } from '@/entities/task/server-cache';

const TODAY = '2026-09-16';
const IDS = ['a', 'b', 'c'];
const step = (ms: number) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
});
afterEach(() => {
  vi.useRealTimers();
});
function rng(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return Math.floor((s / 2147483648) * n);
  };
}
async function run(seed: number, length: number) {
  const pick = rng(seed + 1);
  let cursor = 1;
  const rows = new Map<string, TaskChange>(
    IDS.map((id) => [id, { ...task, id, date: '2026-09-01', syncSeq: 1, deleted: false } as TaskChange]),
  );
  const heard = new Map<string, number>(); // 응답이나 델타로 클라이언트가 들은 가장 높은 버전
  const hear = (id: string, version: number) => heard.set(id, Math.max(heard.get(id) ?? 0, version));
  const server = { insightsOk: true, changesOk: true, expired: false, broken: false, answer: 'now' as 'now' | 'late' | 'lost', page: 10 };
  const write = (id: string, patch: Partial<Task>, deleted = false) => {
    const row = rows.get(id) as TaskChange;
    const next = { ...row, ...patch, deleted, version: row.version + 1, syncSeq: ++cursor } as TaskChange;
    rows.set(id, next);
    return next;
  };
  const bare = ({ syncSeq: _s, deleted: _d, ...row }: TaskChange) => row as Task;
  const { transport } = createOnlineOnlyTransport();
  let reads = 0;
  transport.snapshot = async () => ({ tasks: [], projects: [project], cursor });
  transport.changes = async ({ cursor: since }): Promise<SyncChangesResponse> => {
    await new Promise((r) => setTimeout(r, 5));
    if (!server.changesOk) throw new Error('503');
    if (server.expired) {
      server.expired = false;
      throw new SyncCursorExpiredError();
    }
    const rest = [...rows.values()].filter((r) => r.syncSeq > since).sort((x, y) => x.syncSeq - y.syncSeq);
    const page = rest.slice(0, server.page);
    for (const r of page) hear(r.id, r.version);
    const unreadable = { ...project, syncSeq: 0, deleted: false, get name(): string { throw new Error('apply'); } };
    return { tasks: page, projects: server.broken ? [unreadable] : [], cursor: page.at(-1)?.syncSeq ?? Math.max(since, cursor), hasMore: rest.length > page.length };
  };
  transport.update = async ({ id, patch }) => {
    const answer = server.answer;
    if (rows.get(id)?.deleted) throw new Error('404');
    const saved = write(id, patch as Partial<Task>);
    if (answer === 'late') await new Promise((r) => setTimeout(r, 400));
    if (answer === 'lost') throw new Error('network');
    hear(id, saved.version);
    return { task: bare(saved) };
  };
  transport.remove = async (id) => {
    if (server.answer === 'lost') throw new Error('network');
    if (!rows.get(id)?.deleted) write(id, {}, true);
    hear(id, Number.POSITIVE_INFINITY);
    return { id };
  };
  transport.insights = async (input) => {
    reads++;
    const tasks = [...rows.values()].filter((r) => !r.deleted && r.status !== 'done' && r.date < TODAY).map(bare);
    const ok = server.insightsOk;
    await new Promise((r) => setTimeout(r, 7));
    if (!ok) throw new Error('503');
    return { ...emptyInsights(input), overdue: { count: tasks.length, tasks } };
  };
  const data = createTaskServerCache('u1', transport, { realtime: false });
  void data.preload({ kind: 'projects' });
  await step(10);
  const observer = new QueryObserver(data.insights.client, data.insights.options({ today: TODAY, days: 7 }));
  observer.subscribe(() => {});
  await step(10);
  const problems: string[] = [];
  const log: string[] = [];
  const outdated = (row: Task) =>
    row.version < ((data as unknown as { reportedVersions: { get(): ReadonlyMap<string, number> } }).reportedVersions.get().get(row.id) ?? 0);
  const check = (at: string) => {
    for (const row of observer.getCurrentResult().data?.overdue.tasks ?? []) {
      const should = row.version < (heard.get(row.id) ?? 0);
      if (should && !outdated(row)) problems.push(`OPEN ${at} ${row.id} v${row.version} heard ${heard.get(row.id)}`);
      if (!should && outdated(row)) problems.push(`LOCKED ${at} ${row.id} v${row.version} heard ${heard.get(row.id)}`);
    }
  };
  const act: Record<string, () => void> = {
    own: () => {
      const id = IDS[pick(3)] as string;
      const shown = observer.getCurrentResult().data?.overdue.tasks.find((r) => r.id === id);
      server.answer = (['now', 'now', 'late', 'lost'] as const)[pick(4)] as 'now';
      const status = (['todo', 'doing', 'done'] as const)[pick(3)] as Task['status'];
      void data.commands.setTaskStatus({ taskId: id, status, task: shown ?? bare(rows.get(id) as TaskChange) }).catch(() => {});
    },
    drop: () => void data.commands.deleteTask({ taskId: IDS[pick(3)] as string }).catch(() => {}),
    broken: () => {
      if (process.env.NOBROKEN) return;
      server.broken = !server.broken;
    },
    remote: () => {
      const id = IDS[pick(3)] as string;
      if (!rows.get(id)?.deleted) write(id, { status: (['todo', 'doing', 'done'] as const)[pick(3)] } as Partial<Task>, pick(8) === 0);
    },
    pull: () => void data.pull().catch(() => {}),
    insights: () => {
      server.insightsOk = !server.insightsOk;
    },
    changes: () => {
      server.changesOk = !server.changesOk;
    },
    expire: () => {
      server.expired = pick(3) === 0 && !process.env.NOEXPIRE;
    },
    page: () => {
      server.page = [1, 2, 10][pick(3)] as number;
    },
    wait: () => {},
  };
  const names = ['own', 'own', 'remote', 'remote', 'pull', 'pull', 'pull', 'insights', 'changes', 'expire', 'page', 'wait', 'drop', 'broken'];
  for (let n = 0; n < length; n++) {
    const name = names[pick(names.length)] as string;
    act[name]?.();
    await step([0, 3, 12, 500][pick(4)] as number);
    log.push(`${name}:${reads}`);
    await step(20);
    const from = problems.length;
    check(`#${n} ${name}`);
    if (process.env.DETAIL && problems.length > from) {
      const first = problems.splice(from);
      await step(500); // 늦은 저장 하나(400ms)가 끝날 시간
      check(`#${n} ${name} +500ms`);
      problems.push(...first.map((p) => `TRANSIENT ${p}`));
    }
  }
  server.insightsOk = true;
  server.changesOk = true;
  server.broken = false;
  server.answer = 'now';
  await step(1000);
  await Promise.all([data.pull().catch(() => {}), step(200)]);
  await step(60_000);
  check('end');
  const shown = JSON.stringify(observer.getCurrentResult().data?.overdue.tasks.map((r) => [r.id, r.version, r.status]));
  const truth = JSON.stringify([...rows.values()].filter((r) => !r.deleted && r.status !== 'done').map((r) => [r.id, r.version, r.status]));
  if (shown !== truth) problems.push(`STALE END shown=${shown} truth=${truth}`);
  await data.dispose();
  return { problems, log, reads };
}
it('model', async () => {
  const kinds = new Map<string, number>();
  let total = 0;
  const counts: number[] = [];
  const examples: string[] = [];
  for (let seed = 0; seed < 1500; seed++) {
    const { problems, reads } = await run(seed, 6 + (seed % 40));
    total += reads;
    counts.push(reads);
    for (const p of problems) {
      const kind = p.split(' ')[0] as string;
      if (process.env.DETAIL) console.log('RESULT all', seed, p);
      if (!kinds.has(kind)) examples.push(`seed ${seed}: ${p}`);
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    }
  }
  console.log('RESULT model problems', JSON.stringify([...kinds]), 'reads', total);
  for (const e of examples) console.log('RESULT example', e);
  for (let i = 0; i < counts.length; i += 60) console.log('COUNTS', i, counts.slice(i, i + 60).join(','));
}, 120_000);
