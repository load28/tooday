import { createHash } from 'node:crypto';
import { expect, test } from 'bun:test';
import { addDays, analyzeTaskPatterns } from '#bff/modules/task/insights';
let seed = 11;
const n = (max: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * max); };
test('same json', () => {
  const hash = createHash('sha1'); const kinds: Record<string, number> = {}; const today = '2026-08-29';
  for (let round = 0; round < 3000; round += 1) {
    const days = n(2) ? 7 : 28;
    const tasks: any[] = Array.from({ length: round < 2 ? 0 : n(90) }, (_, i) => ({ id: `t${i}`, projectId: n(3) ? `p${n(4)}` : null, title: `t${i}`, date: addDays(today, -1 - n(days * 2)), startAt: `${String(n(24)).padStart(2, '0')}:00`, durationMin: 30 + n(5) * 30, status: n(3) ? 'done' : 'todo', version: 1 })).map((t) => (n(4) || new Date(t.date).getUTCDay() !== round % 7 ? t : { ...t, status: 'todo' }));
    const result = analyzeTaskPatterns({ tasks, overdue: tasks.slice(0, 3), overdueCount: Math.min(3, tasks.length), projects: [0, 1, 2].map((p) => ({ id: `p${p}`, name: `P${p}`, color: 'blue' })) as any, today, days: days as any });
    for (const { kind } of result.insights) kinds[kind] = (kinds[kind] ?? 0) + 1;
    hash.update(JSON.stringify(result));
  }
  console.log('BFFJSON|' + hash.digest('hex') + '|' + JSON.stringify(kinds)); expect(kinds.weakWeekday).toBeGreaterThan(0);
});
