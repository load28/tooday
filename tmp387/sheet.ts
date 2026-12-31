import { back, net, openToday, other, page, press, row, say, setup, signup, tap, teardown, until, waitFor, web, world } from './world.ts';
const show = (r: any) => `연 때 ${r.opened}ms, 제목 이력 ${JSON.stringify(r.seen)}, 화면 ${r.path}, 요청 [${r.calls}]`;
const later = async (ids: string[], account: object) => ({ edit: await other(account), id: ids[1] ?? '' });
async function scene(name: string, run: () => Promise<void>) { net.dropChanges = false; try { await run(); } catch (e) { say(`${name} 실패 ${e} ${JSON.stringify((await page.read()).text.slice(0, 200))}`); } }
const openSchedule = () => waitFor(() => page.evaluate(`(() => { const e = [...document.querySelectorAll('button')].find((b) => b.innerText.trim().startsWith('시간')); if (!e) throw new Error('none'); e.click(); })()`));
async function changeStart() {
  if (!(await page.evaluate(`!!document.querySelector('input[type=time]')`))) await openSchedule(); await waitFor(() => page.evaluate(`(() => { const i = document.querySelector('input[type=time]'); if (!i) throw new Error('x'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'11:00'); i.dispatchEvent(new Event('input',{bubbles:true})); })()`));
  await Bun.sleep(300); await press('변경 적용'); await Bun.sleep(1500);
}
await setup();
await scene('산 연결, 연 뒤에 길이가 바뀜', async () => {
  const { account, ids } = await world(); const { edit, id } = await later(ids, account); await openToday(); await tap('업무1번', 800);
  await edit('task.update', { id, patch: { durationMin: 90 } }); await Bun.sleep(800); const shown = ((await page.read()).text.match(/시간\s+[^\n]+\n*[^\n]*/) ?? [''])[0].replace(/\s+/g, ' ');
  await changeStart(); say(`산 연결, 상세를 연 뒤 다른 기기가 길이를 90분으로(화면 "${shown}"), 시각만 바꿔 저장: DB ${await row(id)}`);
});
await scene('시트를 연 뒤 바뀜', async () => {
  const { account, ids } = await world(); const { edit, id } = await later(ids, account); await openToday(); await tap('업무1번', 800); await openSchedule(); await Bun.sleep(500);
  await edit('task.update', { id, patch: { durationMin: 90 } }); await Bun.sleep(800); const chosen = await page.evaluate(`[...document.querySelectorAll('[role=dialog] button')].filter((b) => b.dataset.state === 'on').map((b) => b.innerText).join()`);
  await changeStart(); say(`산 연결, 시트를 연 뒤 다른 기기가 길이를 90분으로(시트에 고른 길이 "${chosen}"), 시각만 바꿔 저장: DB ${await row(id)}`);
});
await scene('느린 답, 바로 시각', async () => {
  const { account, ids } = await world(); const { edit, id } = await later(ids, account); await openToday();
  net.muteSse(); await edit('task.update', { id, patch: { durationMin: 90 } }); await (page as any).emulate(3000); await Bun.sleep(300);
  await tap('업무1번', 300); await changeStart(); await Bun.sleep(8000); say(`조용히 끊김, 왕복 3초, 열자마자(답 전) 시각만 바꿔 저장: DB ${await row(id)}`); await (page as any).emulate(0); await Bun.sleep(4000);
});
await scene('끊김, 제목과 길이', async () => {
  const { account, ids } = await world(); const { edit, id } = await later(ids, account); await openToday();
  net.muteSse(); await edit('task.update', { id, patch: { title: '업무1번 새제목', durationMin: 90 } }); await Bun.sleep(500);
  const r = await tap('업무1번', 1500); say(`조용히 끊김, 누름: ${show(r)}`);
  await changeStart(); say(`조용히 끊김, 시각만 11:00으로 바꿔 저장: DB ${await row(id)}`);
});
await scene('시트의 나머지', async () => {
  const { ids } = await world(); const id = ids[0] ?? ''; await openToday(); await tap('업무0번', 800); const calls = () => page.evaluate(`performance.getEntriesByType('resource').filter((r) => r.name.includes('task.update')).length`);
  await openSchedule(); await Bun.sleep(300); await press('변경 적용'); await Bun.sleep(800); say(`바꾸지 않고 적용: 저장 요청 ${await calls()}개, 시트 ${await page.evaluate(`!!document.querySelector('[role=dialog]')`)}, DB ${await row(id)}`);
  await openSchedule(); await Bun.sleep(300); await press('2시간'); await Bun.sleep(200); await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await Bun.sleep(800); const open = await page.evaluate(`!!document.querySelector('[role=dialog]')`);
  await changeStart(); say(`2시간을 고르고 적용 없이 닫음(열림 ${open}) → 다시 열어 시각만 바꿔 저장: DB ${await row(id)}`);
  await openSchedule(); await Bun.sleep(300); await press('45분'); await press('변경 적용'); await Bun.sleep(1200); say(`길이만 바꿔 저장: DB ${await row(id)}, 저장 요청 ${await calls()}개`);
});
await teardown(); process.exit(0);
