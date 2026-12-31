import { boot, halt, list, M, openProject, page, person, post, settle, sql, tapTab, VARIANTS, waitFor } from './base.ts';
await boot();
const N = 1000;
const { projectId, userId } = await person();
await sql`insert into tasks (id, user_id, project_id, title, date, start_at, duration_min, status, position, sync_seq) select gen_random_uuid(), ${userId}, ${projectId}, '업무 ' || i || case i % 7 when 0 then repeat(' 아주 긴 제목', 30) when 1 then '  두 칸   세 칸' when 2 then ' 👩‍👩‍👧‍👦 "따옴표" <b>&amp;' when 3 then ' ที่นี่ g̈y' when 4 then ' مرحبا' when 5 then ' 끝 칸  ' else '' end, to_char(date '2025-01-01' + i, 'YYYY-MM-DD'), '09:00', 30, case when i > ${N} then 'done' else 'todo' end, 'a' || lpad(i::text, 6, '0'), 1 from generate_series(1, ${N + 60}::int) i`;
const seen: Record<string, [string, string][]> = {};
let v = '';
const say = (k: string, value: unknown) => { (seen[v] ??= []).push([k, JSON.stringify(value)]); };
const ev = (e: string) => page.evaluate(e);
const shot = async () => { await settle(); await Bun.sleep(400); const { data } = await page.send('Page.captureScreenshot', { format: 'png' }); return Bun.hash(data).toString(16); };
const top = `(() => { const b = ${list}.find((b) => b.getBoundingClientRect().top > 200); return b.textContent.slice(0, 8) + ' @' + Math.round(b.getBoundingClientRect().top); })()`;
const heights = `[[...new Set(${list}.map((b) => b.offsetHeight))], ${M}.scrollHeight, ${list}.length]`;
const key = async (k: string, vk: number, modifiers = 0) => { for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: vk, modifiers }); };
const names = async () => (await page.send('Accessibility.getFullAXTree')).nodes.filter((n: any) => n.role?.value === 'button').map((n: any) => n.name?.value);
const pathIs = (p: string) => waitFor(async () => { if (!((await ev('location.pathname')) as string).startsWith(p)) throw new Error(p); });
const away = async () => { const was = await ev(top); await ev(`${list}.find((b) => b.getBoundingClientRect().top > 200).click()`); await pathIs('/tasks/'); await settle(); await page.back(); await pathIs('/projects/'); await settle(); return [was, await ev(top), await ev(`${M}.scrollTop`)]; };
const reset = () => page.send('Page.setFontSizes', { fontSizes: { standard: 16, fixed: 13 } });
for (v of VARIANTS) {
  await openProject(v, projectId, N);
  say('높이', await ev(heights));
  say('그림 맨 위', await shot());
  say('이름', await names());
  for (const y of [777, 20011, 10 ** 6]) { await ev(`${M}.scrollTo(0, ${y})`); say(`그림 ${y}`, await shot()); }
  say('맨 아래에서 뒤로', await away());
  await ev(`${M}.scrollTo(0, 0)`); await settle();
  say('찾기', [await ev(`window.find('업무 613')`), await ev(`Math.round(getSelection().getRangeAt(0).getBoundingClientRect().top)`), await ev(`${M}.scrollTop`)]); await ev(`getSelection().removeAllRanges()`);
  await ev(`${M}.scrollTo(0, 0); ${list}[0].focus()`);
  for (let i = 0; i < 25; i++) await key('Tab', 9);
  say('Tab 25', [await ev(`document.activeElement.textContent.slice(0, 8)`), await ev(`${M}.scrollTop`), await shot()]);
  for (let i = 0; i < 3; i++) await key('Tab', 9, 8);
  say('Shift+Tab 3', [await ev(`document.activeElement.textContent.slice(0, 8)`), await shot()]);
  await ev(`${list}[990].focus()`); say('먼 포커스', [await ev(`${M}.scrollTop`), await shot()]);
  await ev(`document.activeElement.blur(); ${M}.scrollTo(0, 0)`); await settle();
  const box: any = await ev(`(() => { const r = ${list}[3].getBoundingClientRect(); return { x: r.x + 60, y: r.y + 20 }; })()`);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...box, button: 'left', clickCount: 1 }); await Bun.sleep(700);
  say('누른 줄', [await shot(), await ev(`getComputedStyle(${list}[3]).getPropertyValue('--press-dim')`)]);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 1, y: 1, button: 'left', clickCount: 1 }); await settle();
  const id = async (i: number) => (await sql`select id from tasks where user_id = ${userId} and title like ${`업무 ${i}%`} order by length(title) limit 1`)[0].id;
  const [seenRow, farRow] = [await id(6), await id(804)];
  await ev(`${M}.scrollTo(0, 100)`); await settle();
  await ev(`window.frames_ = []; window.on_ = true; (function f() { frames_.push(${list}.slice(0, 12).map((b) => Math.round(b.getBoundingClientRect().top)).join()); if (on_) requestAnimationFrame(f); })()`);
  await post('task.update', { id: seenRow, patch: { status: 'done' } }); await waitFor(async () => { if ((await ev(`${list}.length`)) !== N - 1) throw new Error('x'); }); await settle();
  say('보이는 줄이 완료로', [await ev(`(on_ = false, [...new Set(frames_)].length)`), await ev(heights), await shot()]);
  await post('task.update', { id: seenRow, patch: { status: 'todo' } }); await waitFor(async () => { if ((await ev(`${list}.length`)) !== N) throw new Error('x'); }); await settle();
  say('다시 할 일로', [await ev(heights), await ev(top), await shot()]);
  await ev(`${M}.scrollTo(0, 50000)`); await settle();
  await post('task.update', { id: farRow, patch: { status: 'done' } }); await waitFor(async () => { if ((await ev(`${list}.length`)) !== N - 1) throw new Error('x'); }); await settle();
  say('위의 안 보이는 줄이 빠짐', [await ev(`${M}.scrollTop`), await ev(top), await shot()]);
  await post('task.update', { id: farRow, patch: { status: 'todo' } }); await waitFor(async () => { if ((await ev(`${list}.length`)) !== N) throw new Error('x'); }); await settle();
  await tapTab(2); say('완료 탭', [await ev(heights), await shot()]); await tapTab(0);
  for (const [w, h] of [[320, 600], [1280, 900]]) { await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 }); await ev(`${M}.scrollTo(0, 9000)`); say(`${w}×${h}`, [await ev(heights), await shot()]); }
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  for (const size of [20, 24, 32, 9]) {
    await page.send('Page.setFontSizes', { fontSizes: { standard: size, fixed: 13 } });
    await openProject(v, projectId, N);
    say(`글자 ${size} 높이`, await ev(heights));
    await ev(`${M}.scrollTo(0, 30000)`); await settle(); say(`글자 ${size} 30000에서 뒤로`, await away()); say(`글자 ${size} 그림`, await shot());
  }
  await reset();
  await openProject(v, projectId, N);
  await ev(`document.documentElement.style.textSizeAdjust = '150%'`); await settle(); await tapTab(2); await tapTab(0);
  say('text-size-adjust 150%', [await ev(`getComputedStyle(document.documentElement).textSizeAdjust`), await ev(heights), await ev(`${list}[0].querySelector('span').getBoundingClientRect().height`)]);
  await ev(`document.documentElement.style.textSizeAdjust = ''; document.documentElement.style.zoom = '1.5'`); await settle(); await tapTab(2); await tapTab(0);
  say('zoom 1.5', await ev(heights));
  await ev(`document.documentElement.style.zoom = ''`);
  await page.send('Page.setFontSizes', { fontSizes: { standard: 24, fixed: 13 } }); await settle(); say('열어 둔 채 글자 24', await ev(heights)); await reset();
  const { data } = (await page.send('Page.printToPDF', {})) as any; await Bun.write(`/tmp/${v}.pdf`, Buffer.from(data, 'base64'));
}
const [base, ...rest] = VARIANTS;
for (const [i, [k, value]] of seen[base!]!.entries()) for (const r of rest) {
  const other = seen[r]![i]![1];
  if (k === '이름') { const a = JSON.parse(value), b = JSON.parse(other); const bad = a.map((x: string, j: number) => [x, b[j]]).filter(([x, y]: string[]) => x !== y); console.log(`SAME ${r} 이름 ${a.length}/${b.length}개, 다른 것 ${bad.length}`, JSON.stringify(bad.slice(0, 5))); }
  else console.log(`SAME ${r} ${value === other ? '같음' : '다름'} ${k}`, value === other ? value.slice(0, 160) : `${value} ≠ ${other}`);
}
await halt();
