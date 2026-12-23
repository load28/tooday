// apps/bff/src에 복사해 돌린다: bun src/tmp303.ts <out>
import type { Project, Task } from '@tooday/shared';
import { taskInsightsResponseSchema } from '@tooday/shared';
import * as v from 'valibot';
import { addDays, analyzeTaskPatterns } from '#bff/modules/task/insights';

let state = 303;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
const pick = <T>(items: readonly T[]) => items[int(0, items.length - 1)] as T;
const NAMES = ['영어 공부', "it's", '50% 할인', '$& $1', '<b>굵게</b>', '0', ' ', '🍇', '가'.repeat(50)];
const TODAY = '2026-07-29';
const N = 30000;
const all: string[] = [];
const full: string[] = [];
const kinds: Record<string, number> = {};
const sampled: Record<string, number> = {};
const ranges: Record<string, { min: number; max: number }> = {};
let rejected = 0;
let changed = 0;
for (let n = 0; n < N; n += 1) {
  const days = pick([7, 28] as const);
  const projects: Project[] = Array.from({ length: int(0, 4) }, (_, i) => ({ id: `p${i}`, name: pick(NAMES), color: 'blue', version: 1 }) as Project);
  const chance = Array.from({ length: 24 }, () => pick([0, 0.1, 0.3, 0.5, 0.8, 1]));
  const mode = pick(['hour', 'weekday', 'long', 'project', 'period', 'flat'] as const);
  const durations = pick([[30], [30, 90], [89, 90, 91], [1, 1440], [240, 480, 481], [30, 60, 120, 600]] as const);
  const spread = pick([days, days * 2, 3]);
  const tasks: Task[] = Array.from({ length: pick([0, 5, 9, 10, 12, 30, 60, 200]) }, (_, i) => {
    const back = int(0, spread);
    const hour = int(0, 23);
    const durationMin = pick(durations);
    const project = int(-1, projects.length); // 이름을 모르는 프로젝트도 섞는다
    const key = { hour: hour >> 2, weekday: back % 7, long: durationMin >= 90 ? 1 : 0, project: project + 1, period: back > days ? 1 : 0, flat: 0 }[mode];
    return {
      id: `t${i}`,
      projectId: project < 0 ? null : `p${project}`,
      title: 't',
      date: addDays(TODAY, -back),
      startAt: `${String(hour).padStart(2, '0')}:00`,
      durationMin,
      status: random() < (chance[key] as number) ? 'done' : pick(['todo', 'doing'] as const),
      version: 1,
    } as Task;
  });
  const response = JSON.parse(
    JSON.stringify(analyzeTaskPatterns({ tasks, overdue: [], overdueCount: pick([0, 0, 1, 4, 5, 1234]), projects, today: TODAY, days })),
  );
  const parsed = v.safeParse(taskInsightsResponseSchema, response);
  if (!parsed.success) rejected += 1;
  else if (!Bun.deepEquals(parsed.output, response, true)) changed += 1;
  all.push(JSON.stringify(response.insights));
  let keep = false;
  for (const { kind, params } of response.insights) {
    kinds[kind] = (kinds[kind] ?? 0) + 1;
    if ((sampled[kind] ?? 0) < 60) {
      sampled[kind] = (sampled[kind] ?? 0) + 1;
      keep = true;
    }
    for (const [name, value] of Object.entries(params)) {
      if (typeof value !== 'number') continue;
      const range = (ranges[`${kind}.${name}`] ??= { min: value, max: value });
      range.min = Math.min(range.min, value);
      range.max = Math.max(range.max, value);
    }
  }
  if (keep) full.push(JSON.stringify(response));
}
const out = process.argv[2] as string;
await Bun.write(`${out}.all`, all.join('\n'));
await Bun.write(`${out}.full`, full.join('\n'));
console.log({ N, rejected, changed, full: full.length, kinds });
for (const [name, { min, max }] of Object.entries(ranges).sort()) console.log(name, min, max);
