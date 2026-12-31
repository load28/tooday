import { boot, halt, M, openProject, page, person, settle, sql, VARIANTS } from './base.ts';
await boot();
for (const n of process.env.SIZES!.split(',').map(Number)) {
  await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const { projectId, userId } = await person();
  await sql`insert into tasks (id, user_id, project_id, title, date, start_at, duration_min, status, position, sync_seq) select gen_random_uuid(), ${userId}, ${projectId}, '업무 제목 ' || i, to_char(date '2025-01-01' + (i % 700), 'YYYY-MM-DD'), '09:00', 30, case when i % 2 = 0 then 'todo' else 'done' end, 'a' || lpad(i::text, 6, '0'), 1 from generate_series(1, ${2 * n}::int) i`;
  for (const v of VARIANTS) {
    await openProject(v, projectId, n);
    for (const [rate, speed] of [[4, 1500], [4, 6000], [4, 12000], [4, 30000], [1, 12000], [1, 30000]] as const) {
      await page.send('Emulation.setCPUThrottlingRate', { rate });
      await page.evaluate(`${M}.scrollTo(0, 200)`); await settle(); page.cast.length = 0;
      await page.send('Page.startScreencast', { format: 'png', everyNthFrame: 1, maxWidth: 390, maxHeight: 844 });
      await page.send('Input.synthesizeScrollGesture', { x: 195, y: 500, yDistance: -Math.min(speed * 2, n * 56 - 1200), speed, gestureSourceType: 'mouse', preventFling: true });
      await page.send('Page.stopScreencast'); await page.send('Emulation.setCPUThrottlingRate', { rate: 1 }); await Bun.sleep(300);
      const frames = page.cast.splice(0); const ink: number[] = []; let last = '', moved = 0;
      for (const data of frames) { if (data === last) continue; last = data; moved++;
        ink.push((await page.evaluate(`(async () => { const b = await createImageBitmap(new Blob([Uint8Array.from(atob('${data}'), (c) => c.charCodeAt(0))])).catch((e) => String(e)); if (typeof b === 'string') return -1; const c = new OffscreenCanvas(b.width, b.height), g = c.getContext('2d'); g.drawImage(b, 0, 0); const y0 = Math.round(b.height * 0.3), h = Math.round(b.height * 0.55), d = g.getImageData(Math.round(b.width * 0.1), y0, Math.round(b.width * 0.8), h).data; let dark = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 300) dark++; return dark; })()`)) as number); }
      const s = [...ink].sort((a, b) => a - b), mid = s[s.length >> 1] ?? 0;
      console.log(`CAST n=${n} ×${rate} ${speed}px/초 ${v}: 다른 그림 ${moved}장, 글자 양 가운데 ${mid} 최소 ${s[0]} 최대 ${s.at(-1)}, 절반 밑 ${ink.filter((x) => x < (s.at(-1) ?? 0) / 2).length}장, 80% 밑 ${ink.filter((x) => x < (s.at(-1) ?? 0) * 0.8).length}장`);
    }
  }
}
await halt();
