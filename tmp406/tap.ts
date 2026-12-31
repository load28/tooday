import { boot, halt, openProject, page, person, sql, tapTab, VARIANTS } from './base.ts';
await boot();
const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;
for (const n of process.env.SIZES!.split(',').map(Number)) {
  await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const { projectId, userId } = await person();
  await sql`insert into tasks (id, user_id, project_id, title, date, start_at, duration_min, status, position, sync_seq) select gen_random_uuid(), ${userId}, ${projectId}, '업무 제목 ' || i, to_char(date '2025-01-01' + (i % 700), 'YYYY-MM-DD'), '09:00', 30, case when i % 2 = 0 then 'todo' else 'done' end, 'a' || lpad(i::text, 6, '0'), 1 from generate_series(1, ${2 * n}::int) i`;
  const got: Record<string, number[]> = {};
  for (let round = 0; round < 5; round++) for (const v of round % 2 ? [...VARIANTS].reverse() : VARIANTS) {
    await openProject(v, projectId, n);
    for (const rate of [1, 4]) { await page.send('Emulation.setCPUThrottlingRate', { rate }); await tapTab(2); await tapTab(0); (got[`×${rate} ${v}`] ??= []).push((await tapTab(2)).click); await tapTab(0); }
    await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  }
  for (const [k, xs] of Object.entries(got)) console.log(`TAP n=${n} ${k}: ${med(xs)}ms [${xs.join(',')}]`);
}
await halt();
