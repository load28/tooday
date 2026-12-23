import { expect, it } from 'bun:test';
import { startRefreshTokenSweep as newToken } from '#bff/modules/auth/refresh-token-sweeper';
import { startTombstoneSweep as newTomb } from '#bff/modules/task/tombstone-sweeper';
import { startAuditRetention as newAudit } from '#bff/platform/db/audit-retention';
import { startRefreshTokenSweep as oldToken } from '#bff/old94/refresh-token-sweeper';
import { startTombstoneSweep as oldTomb } from '#bff/old94/tombstone-sweeper';
import { startAuditRetention as oldAudit } from '#bff/old94/audit-retention';
const SIZE = 2; const MAX = 3;
type Step = number | 'throw';
function* sequences<T>(values: T[], length: number): Generator<T[]> {
  if (length === 0) { yield []; return; }
  for (const v of values) for (const rest of sequences(values, length - 1)) yield [v, ...rest];
}
async function run(start: any, options: any, steps: any[], wire: (next: (limit: number, extra?: unknown) => Promise<any>) => any) {
  const lines: any[] = []; const calls: any[] = []; let i = 0; let clock = 1_000_000_000_000;
  const log = (level: string) => (m: string, f: any) => lines.push([level, m, f]);
  const next = async (limit: number, extra?: unknown) => { calls.push([limit, extra]); const s = steps[i++]; if (s === 'throw') throw new Error('x'); return s; };
  const job = start({ logger: { info: log('info'), warn: log('warn'), error: log('error') }, intervalMs: 60_000, runJob: (_: string, w: any) => w(), now: () => (clock += 5), ...wire(next), ...options });
  await job.runNow(); job.stop();
  return { lines, calls };
}
const oldOpt = { batchSize: SIZE, maxBatches: MAX }; const newOpt = { limits: oldOpt };
const RENAMED: Record<string, string> = { refresh_token_sweep_unfinished: 'refresh_tokens_swept', tombstone_prune_unfinished: 'tombstones_pruned' };
const wires: Array<[string, any, any, any[], (n: any) => any]> = [
  ['token', oldToken, newToken, [0, 1, 2, 'throw'], (n) => ({ store: { deleteExpired: n } })],
  ['tomb', oldTomb, newTomb, [...[0, 1, 2].flatMap((tasks) => [0, 1, 2].map((projects) => ({ tasks, projects }))), 'throw'], (n) => ({ pruner: { pruneTombstones: ({ limit, deletedBefore }: any) => n(limit, deletedBefore.getTime()) } })],
  ['audit', oldAudit, newAudit, [0, 1, 2, 'throw'], (n) => ({ db: { selectNoFrom: (e: any) => ({ executeTakeFirstOrThrow: async () => ({ deleted: await n(e.toOperationNode().node.parameters[0].value) }) }) } })],
];
for (const [name, before, after, values, wire] of wires) it(name, async () => {
  let same = 0; let renamed = 0;
  for (const steps of sequences(values, MAX)) {
    const a = await run(before, oldOpt, steps, wire); const b = await run(after, newOpt, steps, wire);
    expect(b.calls).toEqual(a.calls);
    const [line] = b.lines; const old = line && RENAMED[line[1]];
    if (old) { renamed++; expect(b.calls.length).toBe(MAX); expect(steps[MAX - 1]).not.toBe('throw'); line[1] = old; } else same++;
    expect(b.lines).toEqual(a.lines);
  }
  console.log(name, { same, renamed });
});
