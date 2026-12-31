import { boot, diff, halt, list, M, metrics, openProject, page, person, settle, sql, VARIANTS } from './base.ts';
await boot();
const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))]!); };
await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
for (const n of process.env.SIZES!.split(',').map(Number)) {
  await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const { projectId, userId } = await person();
  await sql`insert into tasks (id, user_id, project_id, title, date, start_at, duration_min, status, position, sync_seq) select gen_random_uuid(), ${userId}, ${projectId}, '업무 제목 ' || i, to_char(date '2025-01-01' + (i % 700), 'YYYY-MM-DD'), '09:00', 30, 'todo', 'a' || lpad(i::text, 6, '0'), 1 from generate_series(1, ${n}::int) i`;
  const got: Record<string, Record<string, any[]>> = {};
  for (let round = 0; round < 3; round++) for (const v of round % 2 ? [...VARIANTS].reverse() : VARIANTS) {
    await openProject(v, projectId, n);
    for (const rate of [4, 1]) for (const kind of ['touch', 'mouse']) for (const speed of [1500, 6000]) {
      await page.send('Emulation.setCPUThrottlingRate', { rate });
      await page.evaluate(`${M}.scrollTo(0, 0)`); await settle();
      const before = await metrics();
      await page.evaluate(`window.gaps_ = []; window.tops_ = []; window.on_ = true; { let prev; const m = ${M}; (function f(now) { if (prev && now) { gaps_.push(now - prev); tops_.push(m.scrollTop); } prev = now; if (on_) requestAnimationFrame(f); })(); }`);
      await page.send('Input.synthesizeScrollGesture', { x: 195, y: 500, yDistance: -4000, speed, gestureSourceType: kind, preventFling: true });
      const r = (await page.evaluate(`(on_ = false, { gaps: gaps_, tops: tops_ })`)) as any;
      const moving = r.gaps.filter((_: number, i: number) => i && r.tops[i] !== r.tops[i - 1]);
      ((got[`${kind} ${speed}px/초 ×${rate}`] ??= {})[v] ??= []).push({ ...diff(before, await metrics()), moving, end: r.tops.at(-1), frames: r.gaps.length }); await settle();
    }
  }
  for (const [k, byV] of Object.entries(got)) for (const v of VARIANTS) { const xs = byV[v]!, g = xs.flatMap((x) => x.moving); const m = (f: string) => q(xs.map((x) => x[f]), 0.5);
    console.log(`SCROLL n=${n} ${k} ${v}: 끝 ${xs.map((x) => Math.round(x.end)).join('/')} 움직인 프레임 ${g.length} 간격 가운데 ${q(g, 0.5)} 90% ${q(g, 0.9)} 최대 ${q(g, 1)} | task ${m('task')} script ${m('script')} layout ${m('layout')} style ${m('style')}`); }
}
await halt();
