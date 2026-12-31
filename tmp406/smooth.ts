import { boot, halt, M, list, metrics, diff, openProject, page, person, settle, sql, VARIANTS } from './base.ts';
await boot();
const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;
let shown = false;
for (const n of process.env.SIZES!.split(',').map(Number)) {
  await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const { projectId, userId } = await person();
  await sql`insert into tasks (id, user_id, project_id, title, date, start_at, duration_min, status, position, sync_seq) select gen_random_uuid(), ${userId}, ${projectId}, '업무 제목 ' || i, to_char(date '2025-01-01' + (i % 700), 'YYYY-MM-DD'), '09:00', 30, case when i % 2 = 0 then 'todo' else 'done' end, 'a' || lpad(i::text, 6, '0'), 1 from generate_series(1, ${2 * n}::int) i`;
  const got: Record<string, Record<string, any[]>> = {};
  for (let round = 0; round < Number(process.env.ROUNDS ?? 3); round++) for (const v of round % 2 ? [...VARIANTS].reverse() : VARIANTS) {
    await openProject(v, projectId, n);
    for (const rate of [4, 1]) for (const speed of [1500, 6000, 12000]) {
      await page.send('Emulation.setCPUThrottlingRate', { rate });
      await page.evaluate(`${M}.scrollTo(0, 0)`); await settle();
      await page.evaluate(`window.seen_ = []; window.on_ = true; { const m = ${M}, rows = ${list}, first = rows[0].offsetTop - m.offsetTop, h = m.clientHeight; let last = -1, prev = 0; (function f(now) { const top = m.scrollTop; if (top !== last) { const a = Math.max(0, Math.ceil((top - first) / 56)), b = Math.floor((top + h - first) / 56) - 1; let blank = 0; for (let i = a; i <= b && i < rows.length; i++) if (!rows[i].firstElementChild.checkVisibility({ contentVisibilityAuto: true })) blank++; if (prev) seen_.push([now - prev, blank]); last = top; } prev = now; if (on_) requestAnimationFrame(f); })(); }`);
      const before = await metrics();
      const events = await page.trace(() => page.send('Input.synthesizeScrollGesture', { x: 195, y: 500, yDistance: -Math.min(speed * 2, n * 56 - 600), speed, gestureSourceType: 'mouse', preventFling: true }));
      const work = diff(before, await metrics()); const seen = (await page.evaluate('(on_ = false, seen_)')) as number[][];
      const tally: Record<string, number> = {}; const add = (k: string, c = 1) => { if (c) tally[k] = (tally[k] ?? 0) + c; };
      for (const e of events) { if (e.name === 'DrawFrame') add('그림');
        const t = e.args?.args?.data ?? (e.args?.data?.expected !== undefined ? e.args.data : undefined); if (t && /Scroll/.test(e.args?.name ?? '')) { add('예정', t.expected); add('빠짐', t.dropped_v4); add('빈 타일', t.missing_content); add('기록 안 됨', t.checkerboarded_need_record); }
        const r = e.args?.frame_reporter; if (r) add(r.state.replace('STATE_', '') + (r.affects_smoothness ? '!' : '')); }
      ((got[`×${rate} ${speed}px/초`] ??= {})[v] ??= []).push({ tally, work: work.task, gap: med(seen.map((x) => x[0]!)), blank: seen.filter((x) => x[1]).length, frames: seen.length });
    }
    await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  }
  for (const [k, byV] of Object.entries(got)) for (const v of VARIANTS) { const xs = byV[v]!; const sum: Record<string, number> = {}; for (const x of xs) for (const [s, c] of Object.entries(x.tally)) sum[s] = (sum[s] ?? 0) + (c as number);
    console.log(`SMOOTH n=${n} ${k} ${v}: 본스레드 간격 ${xs.map((x) => Math.round(x.gap)).join('/')}ms 일 ${xs.map((x) => x.work).join('/')}ms 빈 줄 프레임 ${xs.map((x) => `${x.blank}/${x.frames}`).join(' ')} | 화면에 나간 프레임 ${JSON.stringify(sum)}`); }
}
await halt();
