import { back, net, openToday, other, page, press, row, say, setup, signup, tap, teardown, until, waitFor, web, world } from './world.ts';
const show = (r: any) => `연 때 ${r.opened}ms, 제목 이력 ${JSON.stringify(r.seen)}, 화면 ${r.path}, 요청 [${r.calls}]`;
const later = async (ids: string[], account: object) => ({ edit: await other(account), id: ids[1] ?? '' });
async function scene(name: string, run: () => Promise<void>) { net.dropChanges = false; try { await run(); } catch (e) { say(`${name} 실패 ${e} ${JSON.stringify((await page.read()).text.slice(0, 200))}`); } }
async function changeStart() {
  await press('시간'); await waitFor(() => page.evaluate(`(() => { const i = document.querySelector('input[type=time]'); if (!i) throw new Error('x'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'11:00'); i.dispatchEvent(new Event('input',{bubbles:true})); })()`));
  await Bun.sleep(300); await press('변경 적용'); await Bun.sleep(1500);
}
await setup();
await scene('산 연결, 다른 기기가 고친 직후 누름', async () => {
  const { account, ids } = await world(); const { edit, id } = await later(ids, account); await openToday();
  const editing = edit('task.update', { id, patch: { title: '업무1번 새제목' } });
  const r = await tap('업무1번', 1500); await editing; say(`산 연결, 고치는 것과 동시에 누름: ${show(r)}`); await back();
  await edit('task.update', { id: ids[2], patch: { title: '업무2번 새제목' } }); const q = await tap('업무2번', 1500); say(`산 연결, 고친 답을 받고 바로 누름: ${show(q)}`); await back();
  await edit('task.remove', { id: ids[3] }); const d = await tap('업무3번', 1500); say(`산 연결, 지운 답을 받고 바로 누름: ${show(d)} "${d.text}"`);
});
await scene('끊김, 제목과 길이', async () => {
  const { account, ids } = await world(); const { edit, id } = await later(ids, account); await openToday();
  net.muteSse(); await edit('task.update', { id, patch: { title: '업무1번 새제목', durationMin: 90 } }); await Bun.sleep(500);
  const r = await tap('업무1번', 1500); say(`조용히 끊김, 누름: ${show(r)}`);
  await changeStart(); say(`조용히 끊김, 시각만 11:00으로 바꿔 저장: DB ${await row(id)}`);
});
await scene('끊김, 곧바로 시각', async () => {
  const { account, ids } = await world(); const { edit, id } = await later(ids, account); await openToday();
  await (page as any).emulate(400); net.muteSse(); await edit('task.update', { id, patch: { durationMin: 90 } }); await Bun.sleep(500);
  const r = await tap('업무1번', 30); await press('시간'); const r2 = await page.evaluate(`document.querySelector('input[type=time]')?.value ?? '시트 아직'`);
  await changeStart(); await Bun.sleep(1000); say(`조용히 끊김, 왕복 400ms, 열자마자 시트를 열어 저장(${r.opened}, ${r2}): DB ${await row(id)}`); await (page as any).emulate(0);
});
await scene('끊김, 언제 새것', async () => {
  const { account, ids } = await world(); const { edit, id } = await later(ids, account); await openToday();
  net.muteSse(); await edit('task.update', { id, patch: { title: '업무1번 새제목' } }); await Bun.sleep(300);
  await tap('업무1번', 300); say(`조용히 끊김, 열어 둔 상세가 새 제목이 되기까지: ${await until('새제목', 90_000)}`);
});
await scene('끊김, 지워짐', async () => {
  const { account, ids } = await world(); const { edit, id } = await later(ids, account); await openToday();
  net.muteSse(); await edit('task.remove', { id }); await Bun.sleep(300);
  const r = await tap('업무1번', 1500); say(`조용히 끊김, 지워진 업무를 누름: ${show(r)} "${r.text}"`);
  if (r.opened !== null) { await press('할 일'); await Bun.sleep(400); await press('완료'); await Bun.sleep(1500); say(`  상태를 바꿔 저장: "${(await page.read()).text.replace(/\s+/g, ' ').slice(0, 200)}" DB ${await row(id)}`); }
});
await scene('신호만 잃음', async () => {
  const { account, ids } = await world(); const { edit, id } = await later(ids, account); await openToday();
  net.dropChanges = true; await edit('task.update', { id, patch: { title: '업무1번 새제목' } }); await Bun.sleep(300);
  const r = await tap('업무1번', 1500); say(`신호만 잃음, 누름: ${show(r)}`); say(`  새 제목이 되기까지: ${await until('새제목', 80_000)}`);
});
await scene('계정이 바뀜', async () => {
  await world(); await openToday(); await signup(); await Bun.sleep(300);
  const r = await tap('업무1번', 4000); say(`다른 탭이 다른 계정으로 로그인, 앞 계정의 업무를 누름: ${show(r)} "${r.text}"`);
  if (r.path.startsWith('/tasks/')) { await press('할 일'); await Bun.sleep(400); await press('완료'); await Bun.sleep(3000); const s = await page.read(); say(`  저장하면: ${s.path} "${s.text.replace(/\s+/g, ' ').slice(0, 120)}"`); }
});
await scene('범위 밖', async () => {
  const { account, ids } = await world(); const { edit, id } = await later(ids, account); await edit('task.update', { id, patch: { date: '2020-01-01' } });
  await openToday(); const r = await page.evaluate(`!!window.__TSR_ROUTER__`); 
  await page.evaluate(`{ performance.clearResourceTimings(); window.__TSR_ROUTER__?.navigate({ to: '/tasks/$taskId', params: { taskId: '${id}' } }); }`); await Bun.sleep(1500);
  const calls = await page.evaluate(`performance.getEntriesByType('resource').filter((r) => r.name.includes('/trpc/')).map((r) => r.name.split('/trpc/')[1].split('?')[0]).join()`);
  say(`범위 밖 업무로 이동(${r}): ${(await page.read()).path} 제목 ${await page.evaluate(`document.querySelector('input')?.value`)} 요청 [${calls}]`);
  await page.open(`${web}/tasks/${id}`); await Bun.sleep(2000); say(`주소로 바로 열기: 제목 ${await page.evaluate(`document.querySelector('input')?.value`)} 요청 [${await page.evaluate(`performance.getEntriesByType('resource').filter((r) => r.name.includes('/trpc/')).map((r) => r.name.split('/trpc/')[1].split('?')[0]).join()`)}]`);
});
await teardown(); process.exit(0);
