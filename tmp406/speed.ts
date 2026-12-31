import { boot, halt, list, M, metrics, diff, openProject, page, person, settle, sql, tapTab, VARIANTS } from './base.ts';
await boot();
const ROUNDS = Number(process.env.ROUNDS ?? 6);
const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return Math.round((s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2); };
for (const n of process.env.SIZES!.split(',').map(Number)) {
  await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const { projectId, userId } = await person();
  await sql`insert into tasks (id, user_id, project_id, title, date, start_at, duration_min, status, position, sync_seq) select gen_random_uuid(), ${userId}, ${projectId}, '업무 제목 ' || i, to_char(date '2025-01-01' + (i % 700), 'YYYY-MM-DD'), '09:00', 30, case when i % 2 = 0 then 'todo' else 'done' end, 'a' || lpad(i::text, 6, '0'), 1 from generate_series(1, ${2 * n}::int) i`;
  const got: any = Object.fromEntries(VARIANTS.map((v) => [v, { done: [], todo: [], scroll: [], worst: [] }]));
  for (let round = 0; round < ROUNDS; round++) for (const v of round % 2 ? [...VARIANTS].reverse() : VARIANTS) {
    await openProject(v, projectId, n);
    await page.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await tapTab(2); await tapTab(0);
    got[v].done.push(await tapTab(2));
    got[v].todo.push(await tapTab(0));
    if (n >= 300) {
      const before = await metrics();
      const gaps = (await page.evaluate(`new Promise((r) => { const gaps = []; let prev, k = 0; const m = ${M}; const tick = (now) => { if (prev !== undefined) gaps.push(now - prev); prev = now; if (k++ > 60) r(gaps); else { m.scrollTop += 500; requestAnimationFrame(tick); } }; requestAnimationFrame(tick); })`)) as number[];
      got[v].scroll.push({ ...diff(before, await metrics()), click: med(gaps) }); got[v].worst.push(Math.max(...gaps)); await settle();
    }
    await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  }
  for (const k of ['done', 'todo', 'scroll']) for (const v of VARIANTS) if (got[v][k].length) console.log(`SPEED n=${n} ${k} ${v}: ` + ['click', 'task', 'script', 'layout', 'style'].map((f) => `${f}=${med(got[v][k].map((x: any) => x[f]))}`).join(' ') + ` | click [${got[v][k].map((x: any) => Math.round(x.click)).join(',')}]` + (k === 'scroll' ? ` worst [${got[v].worst.map(Math.round).join(',')}]` : ''));
}
await halt();
