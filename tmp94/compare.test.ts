import { afterAll, expect, it } from 'bun:test';
import { sql } from 'kysely';
import { SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { startRefreshTokenSweep as newToken } from '#bff/modules/auth/refresh-token-sweeper';
import { SqlTaskStore, SqlTombstonePruner } from '#bff/modules/task/adapters/sql';
import { startTombstoneSweep as newTomb } from '#bff/modules/task/tombstone-sweeper';
import { startAuditRetention as oldAudit } from '#bff/old94/audit-retention';
import { startRefreshTokenSweep as oldToken } from '#bff/old94/refresh-token-sweeper';
import { startTombstoneSweep as oldTomb } from '#bff/old94/tombstone-sweeper';
import { startAuditRetention as newAudit } from '#bff/platform/db/audit-retention';
import { lockedJobRunner } from '#bff/platform/db/job-lock';
import { createPostgresDatabase } from '#bff/platform/db/postgres';
import { ownerDatabase, pgAppTestUrl, testDatabase } from '#bff/platform/db/testing';
import { silentLogger } from '#bff/platform/testing';

type Step = any;
const UNFINISHED: Record<string, string> = { refresh_token_sweep_unfinished: 'refresh_tokens_swept', tombstone_prune_unfinished: 'tombstones_pruned' };
type Event = { kind: 'none' | 'stop' | 'overlap' | 'closed' | 'hang'; at: number };

function* sequences<T>(values: T[], length: number): Generator<T[]> {
  if (length === 0) { yield []; return; }
  for (const v of values) for (const rest of sequences(values, length - 1)) yield [v, ...rest];
}
const tick = () => new Promise<void>((r) => setImmediate(r));

async function run(start: any, options: any, steps: Step[], event: Event, wire: (next: any) => any) {
  const trace: any[] = []; let i = 0; let clock = 1_000_000_000_000; let job: any;
  const log = (level: string) => (m: string, f: any) => trace.push(['log', level, m, JSON.stringify(f)]);
  const next = async (limit: number, extra?: unknown) => {
    const n = i++;
    trace.push(['call', limit, extra]);
    if (event.at === n && event.kind === 'stop') { await Promise.resolve(); job.stop(); trace.push(['stop']); }
    if (event.at === n && event.kind === 'overlap') { await Promise.resolve(); void job.runNow(); trace.push(['overlap']); }
    if (event.kind === 'hang' && n >= event.at) return new Promise(() => {});
    if (event.kind === 'closed' && n >= event.at) throw new Error('pool closed');
    const s = steps[n];
    if (s === undefined) throw new Error('더 부름');
    if (s === 'throw') throw new Error('x');
    return s;
  };
  job = start({ logger: { info: log('info'), warn: log('warn'), error: log('error') }, intervalMs: 60_000, runJob: (_: string, w: any) => w(), now: () => (clock += 5), ...wire(next), ...options });
  const done = job.runNow();
  if (event.kind === 'hang') { for (let k = 0; k < 3; k++) await tick(); } else await done;
  job.stop();
  return trace;
}

const oldOpt = (batchSize: number, maxBatches: number) => ({ batchSize, maxBatches });
const newOpt = (batchSize: number, maxBatches: number) => ({ limits: { batchSize, maxBatches } });
const full = (step: Step, size: number) => (typeof step === 'number' ? step >= size : step.tasks >= size || step.projects >= size);
const isStep = (s: Step) => s !== 'throw' && s !== undefined;
const wires: Array<[string, any, any, (values: number[]) => Step[], (n: any) => any]> = [
  ['token', oldToken, newToken, (v) => v, (n) => ({ store: { deleteExpired: n } })],
  ['tomb', oldTomb, newTomb, (v) => v.flatMap((tasks) => v.map((projects) => ({ tasks, projects }))), (n) => ({ pruner: { pruneTombstones: ({ limit, deletedBefore }: any) => n(limit, deletedBefore.getTime()) } })],
  ['audit', oldAudit, newAudit, (v) => v, (n) => ({ db: { selectNoFrom: (e: any) => ({ executeTakeFirstOrThrow: async () => ({ deleted: await n(e.toOperationNode().node.parameters[0].value) }) }) } })],
];

function check(before: any[], after: any[], steps: Step[], size: number, max: number, name: string) {
  const calls = after.filter(([k]) => k === 'call').length;
  let renamed = false;
  for (const entry of after) {
    const old = entry[0] === 'log' && UNFINISHED[entry[2]];
    if (!old) continue;
    renamed = true;
    expect(calls).toBe(max);
    expect(steps.slice(0, max).every((s) => isStep(s) && full(s, size))).toBe(true);
    entry[2] = old;
  }
  expect(after).toEqual(before);
  const reached = calls === max && steps.slice(0, max).every((s) => isStep(s) && full(s, size)) && after.some(([k, l]) => k === 'log' && l === 'info');
  if (name !== 'audit') expect(renamed).toBe(reached);
  return renamed;
}

for (const [name, before, after, values, wire] of wires) {
  it(`${name} 전수`, async () => {
    const counts: Record<string, { all: number; renamed: number }> = {};
    const events: Event[] = [{ kind: 'none', at: -1 }];
    for (const kind of ['stop', 'overlap', 'closed', 'hang'] as const) for (let at = 0; at < 3; at++) events.push({ kind, at });
    for (const steps of sequences([...values([0, 1, 2]), 'throw'], 3)) for (const event of events) {
      const a = await run(before, oldOpt(2, 3), steps, event, wire);
      const b = await run(after, newOpt(2, 3), steps, event, wire);
      const c = (counts[event.kind] ??= { all: 0, renamed: 0 });
      c.all++; if (check(a, b, steps, 2, 3, name)) c.renamed++;
    }
    console.log('RESULT 전수', name, JSON.stringify(counts));
  }, 600_000);

  it(`${name} 긴 무작위`, async () => {
    let seed = 94; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    let renamed = 0; let failed = 0; const N = 20_000;
    for (let k = 0; k < N; k++) {
      const size = 1 + rnd(5); const max = 1 + rnd(40);
      const count = () => (rnd(12) ? size + (rnd(20) ? 0 : 1) : rnd(size));
      const steps = Array.from({ length: max }, () => (rnd(80) === 0 ? 'throw' : name === 'tomb' ? { tasks: count(), projects: rnd(2) ? count() : rnd(size) } : count()));
      const kinds = ['none', 'stop', 'overlap', 'closed', 'hang'] as const;
      const event: Event = { kind: kinds[rnd(5)] as Event['kind'], at: rnd(max) };
      const a = await run(before, oldOpt(size, max), steps, event, wire);
      const b = await run(after, newOpt(size, max), steps, event, wire);
      if (a.some(([, l]) => l === 'error')) failed++;
      if (check(a, b, steps, size, max, name)) renamed++;
    }
    console.log('RESULT 무작위', name, JSON.stringify({ all: N, renamed, failed }));
  }, 600_000);

  it(`${name} 기본 한도`, async () => {
    const F = name === 'tomb' ? { tasks: 5000, projects: 0 } : 5000; const P = name === 'tomb' ? { tasks: 4999, projects: 4999 } : 4999;
    for (const steps of [Array(100).fill(F), [...Array(99).fill(F), P], [F, P], [P], [...Array(50).fill(F), 'throw']]) {
      const a = await run(before, {}, steps, { kind: 'none', at: -1 }, wire);
      const b = await run(after, {}, steps, { kind: 'none', at: -1 }, wire);
      check(a, b, steps, 5000, 100, name);
    }
    console.log('RESULT 기본', name);
  });
}

/** 실제 PostgreSQL: 감사 기록과 삭제 표식을 지우는 도중(at번째 배치를 부르기 직전)에 종료처럼 stop 뒤 풀을 닫는다. */
async function real(which: 'tomb' | 'audit', version: 'old' | 'new', at: number) {
  const shared = await testDatabase(); const owner = await ownerDatabase();
  if (which === 'audit') await sql`insert into audit_events (id, event, user_id, occurred_at) select gen_random_uuid(), 'x', gen_random_uuid(), now() - interval '2 years' from generate_series(1, 7)`.execute(owner);
  else {
    const user = await new SqlUserStore(shared).create({ email: 'cmp@tooday.app', password: 'correct-horse-battery', name: '비교', requestId: null } as any);
    const tasks = new SqlTaskStore(shared);
    for (let i = 0; i < 7; i++) { const t = await tasks.create({ userId: user.id, title: 't', projectId: null, date: '2026-11-29', startAt: '09:00', durationMin: 30 } as any); await tasks.remove({ userId: user.id, id: t.id }); }
    await sql`update tasks set deleted_at = now() - interval '40 days'`.execute(owner);
  }
  const db = createPostgresDatabase({ url: pgAppTestUrl, logger: silentLogger, timeouts: { statementTimeoutMs: 10_000, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 5_000, queryResponseTimeoutMs: 30_000 } } as any);
  const lines: any[] = []; const log = (l: string) => (m: string, f: any) => lines.push([l, m, f]);
  let calls = 0; let closing: Promise<void> | undefined; let job: any;
  const before = async () => { if (calls++ === at) { job.stop(); closing = db.destroy(); } };
  const pruner = new SqlTombstonePruner(db);
  const watched = db.withPlugin({ transformQuery: ({ node }: any) => node, transformResult: async ({ result }: any) => result } as any);
  const wire: any = which === 'tomb'
    ? { pruner: { pruneTombstones: async (i: any) => { await before(); return pruner.pruneTombstones(i); } } }
    : { db: { selectNoFrom: (e: any) => { const q = watched.selectNoFrom(e); return { executeTakeFirstOrThrow: async () => { await before(); return q.executeTakeFirstOrThrow(); } }; } } };
  const start: any = which === 'tomb' ? (version === 'old' ? oldTomb : newTomb) : version === 'old' ? oldAudit : newAudit;
  job = start({ logger: { info: log('info'), warn: log('warn'), error: log('error') }, intervalMs: 60_000, runJob: lockedJobRunner(db), ...wire, ...(version === 'old' ? oldOpt(2, 3) : newOpt(2, 3)) });
  await job.runNow(); job.stop(); await (closing ?? db.destroy());
  const left = which === 'audit' ? await sql<any>`select count(*)::int as n from audit_events where event = 'x'`.execute(owner) : await sql<any>`select count(*)::int as n from tasks where deleted_at is not null`.execute(owner);
  return { lines, calls, left: left.rows[0].n };
}
for (const which of ['tomb', 'audit'] as const) it(`실제 DB ${which}`, async () => {
  for (const at of [0, 1, 2, 99]) {
    const a = await real(which, 'old', at); const b = await real(which, 'new', at);
    console.log('RESULT 실제', which, at, JSON.stringify(a), JSON.stringify(b));
    for (const line of b.lines) line[1] = UNFINISHED[line[1]] ?? line[1];
    expect(b).toEqual(a);
  }
}, 60_000);
afterAll(() => {});
