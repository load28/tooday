import { boot, diff, halt, list, M, metrics, openProject, page, person, settle, sql, tapTab, VARIANTS } from './base.ts';
await boot();
const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))]!); };
const ROUNDS = 4;
for (const n of process.env.SIZES!.split(',').map(Number)) {
  await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const { projectId, userId } = await person();
  await sql`insert into tasks (id, user_id, project_id, title, date, start_at, duration_min, status, position, sync_seq) select gen_random_uuid(), ${userId}, ${projectId}, '업무 제목 ' || i, to_char(date '2025-01-01' + (i % 700), 'YYYY-MM-DD'), '09:00', 30, case when i % 2 = 0 then 'todo' else 'done' end, 'a' || lpad(i::text, 6, '0'), 1 from generate_series(1, ${2 * n}::int) i`;
  const got: Record<string, Record<string, any[]>> = {};
  const put = (k: string, v: string, x: any) => { ((got[k] ??= {})[v] ??= []).push(x); };
  for (let round = 0; round < ROUNDS; round++) for (const v of round % 2 ? [...VARIANTS].reverse() : VARIANTS) {
    await openProject(v, projectId, n);
    await page.evaluate(`${M}.scrollTo(0, 0)`); await settle();
    for (const rate of [4, 1]) {
      await page.send('Emulation.setCPUThrottlingRate', { rate });
      if (rate === 4) { await tapTab(2); await tapTab(0); put('탭 완료 ×4', v, await tapTab(2)); put('탭 할 일 ×4', v, await tapTab(0)); }
      for (const step of [20, 100]) {
        await page.evaluate(`${M}.scrollTo(0, 0)`); await settle();
        const before = await metrics();
        const gaps = (await page.evaluate(`new Promise((r) => { const gaps = []; let prev, k = 0; const m = ${M}; const tick = (now) => { if (prev !== undefined) gaps.push(now - prev); prev = now; if (k++ > 40) r(gaps); else { m.scrollTop += ${step}; requestAnimationFrame(tick); } }; requestAnimationFrame(tick); })`)) as number[];
        const d = diff(before, await metrics()); put(`스크롤 ${step}px/프레임 ×${rate}`, v, { gaps, ...d, frames: 41 });
      }
      await page.evaluate(`${M}.scrollTo(0, 0)`); await settle();
      const before = await metrics();
      await page.evaluate(`window.gaps_ = []; window.on_ = true; { let prev; (function f(now) { if (prev && now) gaps_.push(now - prev); prev = now; if (on_) requestAnimationFrame(f); })(); }`);
      await page.send('Input.synthesizeScrollGesture', { x: 195, y: 600, yDistance: -3000, speed: 3000, gestureSourceType: 'touch' });
      const gaps = (await page.evaluate(`(on_ = false, gaps_)`)) as number[];
      put(`손가락 3000px/초 ×${rate}`, v, { gaps, ...diff(before, await metrics()), frames: gaps.length }); await settle();
      await page.evaluate(`${M}.scrollTo(0, 0)`); await settle();
      const b2 = await metrics();
      const box: any = await page.evaluate(`(() => { const r = ${list}[3].getBoundingClientRect(); return { x: r.x + 60, y: r.y + 20 }; })()`);
      await page.evaluate(`window.gaps_ = []; window.on_ = true; { let prev; (function f(now) { if (prev && now) gaps_.push(now - prev); prev = now; if (on_) requestAnimationFrame(f); })(); }`);
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...box, button: 'left', clickCount: 1 }); await Bun.sleep(400);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 1, y: 1, button: 'left', clickCount: 1 }); await Bun.sleep(400);
      const g2 = (await page.evaluate(`(on_ = false, gaps_)`)) as number[];
      put(`누름 효과 ×${rate}`, v, { gaps: g2, ...diff(b2, await metrics()), frames: g2.length }); await settle();
    }
    await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await page.evaluate(`${M}.scrollTo(0, 0)`); await settle();
  }
  for (const [k, byV] of Object.entries(got)) for (const v of VARIANTS) {
    const xs = byV[v]!; const m = (f: string) => q(xs.map((x) => x[f]), 0.5);
    console.log(`SCROLL n=${n} ${k} ${v}: ` + (xs[0].gaps ? `프레임 간격 가운데 ${q(xs.flatMap((x) => x.gaps), 0.5)} 90% ${q(xs.flatMap((x) => x.gaps), 0.9)} 최대 ${q(xs.flatMap((x) => x.gaps), 1)} | 프레임당 일 ${(xs.reduce((a, x) => a + x.task, 0) / xs.reduce((a, x) => a + x.frames, 0)).toFixed(1)}ms` : `click ${m('click')} [${xs.map((x) => x.click).join(',')}]`) + ` | task ${m('task')} script ${m('script')} layout ${m('layout')} style ${m('style')}`);
  }
}
await halt();
