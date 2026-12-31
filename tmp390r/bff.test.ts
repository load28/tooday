import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { expect, test } from 'bun:test';
import { taskInsightsResponseSchema } from '@tooday/shared';
import * as v from 'valibot';
import { addDays, analyzeTaskPatterns } from '#bff/modules/task/insights';
let s = 20261231;
const r = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
const n = (m: number) => Math.floor(r() * m);
const P = Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, name: `프로젝트 ${i}`, color: (['blue', 'mint', 'violet', 'amber', 'pink', 'gray', 'blue'] as const)[i] }));
test('r', () => {
  const all: unknown[] = []; const today = '2026-12-31'; const kinds: Record<string, number> = {};
  for (let k = 0; k < 600; k += 1) {
    const days = k % 2 ? 7 : 28; const bias = n(7);
    const make = (id: string, date: string, status: string) => ({ id, projectId: n(4) ? `p${n(9)}` : null, title: `업무 ${id}`, date, startAt: `${String(n(24)).padStart(2, '0')}:${n(2) ? '00' : '30'}`, durationMin: 15 + n(20) * 15, status, version: 1 });
    const tasks = Array.from({ length: k < 4 ? 0 : n(k % 5 === 0 ? 12 : 120) }, (_, i) => { const date = addDays(today, -1 - n(days * 2)); const weak = (new Date(date).getUTCDay() + 6) % 7 === bias; return make(`t${i}`, date, n(10) < (weak ? 2 : 7) ? 'done' : 'todo'); });
    const total = n(3) ? n(45) : 0; const overdue = Array.from({ length: Math.min(total, 25) }, (_, i) => make(`o${i}`, addDays(today, -1 - n(60)), 'todo'));
    const res = analyzeTaskPatterns({ tasks, overdue, overdueCount: total, projects: P, today, days } as any);
    v.parse(taskInsightsResponseSchema, res); for (const i of res.insights) kinds[i.kind] = (kinds[i.kind] ?? 0) + 1; all.push(res);
  }
  const json = JSON.stringify(all); writeFileSync('/tmp/r-responses.json', json);
  console.log(`R|BFF|${all.length}|${createHash('sha1').update(json).digest('hex')}|${JSON.stringify(kinds)}`); expect(all.length).toBe(600);
});
