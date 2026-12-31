import { boot, halt, list, M, openProject, page, person, settle, sql, VARIANTS } from './base.ts';
await boot();
const N = Number(process.env.SIZES);
const { projectId, userId } = await person();
await sql`insert into tasks (id, user_id, project_id, title, date, start_at, duration_min, status, position, sync_seq) select gen_random_uuid(), ${userId}, ${projectId}, '업무 제목 ' || i, to_char(date '2025-01-01' + (i % 700), 'YYYY-MM-DD'), '09:00', 30, 'todo', 'a' || lpad(i::text, 6, '0'), 1 from generate_series(1, ${N}::int) i`;
for (const v of VARIANTS) {
  await openProject(v, projectId, N);
  for (const [rate, speed] of [[4, 3000], [4, 12000], [4, 30000], [1, 12000], [1, 30000]]) {
    await page.send('Emulation.setCPUThrottlingRate', { rate });
    await page.evaluate(`${M}.scrollTo(0, 0)`); await settle();
    await page.evaluate(`window.seen_ = []; window.on_ = true; { const m = ${M}, rows = ${list}, first = rows[0].offsetTop - m.offsetTop, h = m.clientHeight; let last = -1; (function f() { const top = m.scrollTop; if (top !== last) { const a = Math.max(0, Math.ceil((top - first) / 56)), b = Math.floor((top + h - first) / 56) - 1; let blank = 0; for (let i = a; i <= b && i < rows.length; i++) if (!rows[i].firstElementChild.checkVisibility({ contentVisibilityAuto: true })) blank++; seen_.push([Math.round(top - last), blank, b - a + 1]); last = top; } if (on_) requestAnimationFrame(f); })(); }`);
    await page.send('Input.synthesizeScrollGesture', { x: 195, y: 500, yDistance: -30000, speed, gestureSourceType: 'mouse', preventFling: true });
    const s = (await page.evaluate(`(on_ = false, seen_)`)) as number[][];
    const steps = s.slice(1).map((x) => x[0]!).sort((a, b) => a - b);
    console.log(`SCROLL 빈 줄 n=${N} ${v} ×${rate} ${speed}px/초: 프레임 ${s.length}, 한 프레임에 간 거리 가운데 ${steps[steps.length >> 1]} 최대 ${steps.at(-1)}, 빈 줄이 있던 프레임 ${s.filter((x) => x[1]).length}, 가장 많을 때 ${Math.max(...s.map((x) => x[1]!))}/${s[0]![2]}줄`);
  }
  await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
}
await halt();
