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
await scene('산 연결, 다른 기기가 고친 직후 누름', async () => {
  const { account, ids } = await world(); const { edit, id } = await later(ids, account); await openToday();
  const editing = edit('task.update', { id, patch: { title: '업무1번 새제목' } });
  const r = await tap('업무1번', 1500); await editing; say(`산 연결, 고치는 것과 동시에 누름: ${show(r)}`); await back();
  await edit('task.update', { id: ids[2], patch: { title: '업무2번 새제목' } }); const q = await tap('업무2번', 1500); say(`산 연결, 고친 답을 받고 바로 누름: ${show(q)}`); await back();
  await edit('task.delete', { id: ids[3] }); const d = await tap('업무3번', 1500); say(`산 연결, 지운 답을 받고 바로 누름: ${show(d)} "${d.text}"`);
});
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
await scene('느린 답', async () => {
  const { account, ids } = await world(); const { edit, id } = await later(ids, account); await openToday();
  net.muteSse(); await edit('task.update', { id, patch: { title: '업무1번 새제목', durationMin: 90 } }); await (page as any).emulate(3000); await Bun.sleep(300);
  const r = await tap('업무1번', 1000); say(`조용히 끊김, 왕복 3초, 누름: ${show(r)}`);
  if (r.opened !== null) { await press('할 일'); await Bun.sleep(300); await press('완료'); const t = await until('새제목', 20_000); await Bun.sleep(5000); say(`  답이 오기 전에 완료로 저장: 새 제목까지 ${t}, DB ${await row(id)}`); await changeStart(); await Bun.sleep(6000); say(`  답이 온 뒤 시각만 바꿔 저장: DB ${await row(id)}`); }
  await (page as any).emulate(0); await Bun.sleep(4000);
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
await scene('끊김, 언제 새것', async () => {
  const { account, ids } = await world(); const { edit, id } = await later(ids, account); await openToday();
  net.muteSse(); await edit('task.update', { id, patch: { title: '업무1번 새제목' } }); await Bun.sleep(300);
  await tap('업무1번', 300); say(`조용히 끊김, 열어 둔 상세가 새 제목이 되기까지: ${await until('새제목', 90_000)}`);
});
await scene('끊김, 지워짐', async () => {
  const { account, ids } = await world(); const { edit, id } = await later(ids, account); await openToday();
  net.muteSse(); await edit('task.delete', { id }); await Bun.sleep(300);
  const r = await tap('업무1번', 1500); say(`조용히 끊김, 지워진 업무를 누름: ${show(r)} "${r.text}"`);
  if (r.opened !== null) { await press('할 일'); await Bun.sleep(400); await press('완료'); await Bun.sleep(1500); say(`  상태를 바꿔 저장: "${(await page.read()).text.replace(/\s+/g, ' ').slice(0, 200)}" DB ${await row(id)}`); }
});
await scene('신호만 잃음', async () => {
  const { account, ids } = await world(); const { edit, id } = await later(ids, account); await openToday();
  net.dropChanges = true; await edit('task.update', { id, patch: { title: '업무1번 새제목' } }); await Bun.sleep(300);
  const r = await tap('업무1번', 1500); say(`신호만 잃음, 누름: ${show(r)}`); say(`  새 제목이 되기까지: ${await until('새제목', 80_000)}`);
});
const clickOnly = (title: string) => page.evaluate(`{ const e = [...document.querySelectorAll('button')].filter((b) => b.innerText.includes('${title}')).at(-1); setTimeout(() => e.click()); }`);
const watch = async (ms: number) => { const seen: string[] = []; const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const { path, text } = await page.read(); const v = `${path.replace(/[0-9a-f-]{36}/, 'ID')} ${text.replace(/\s+/g, ' ').slice(0, 40)}`; if (seen.at(-1)?.split('ms ')[1] !== v) seen.push(`${Date.now() - t0}ms ${v}`); } catch {} await Bun.sleep(10); } return seen.join(' → '); };
await scene('계정이 바뀜', async () => {
  await world(); await openToday(); await signup(); await Bun.sleep(300); await clickOnly('업무1번');
  say(`다른 탭이 다른 계정으로 로그인, 앞 계정의 업무를 누름: ${await watch(4000)}`);
});
await scene('세션이 끝남', async () => {
  const { account } = await world(); const edit = await other(account); await openToday(); net.muteSse(); await edit('auth.logoutAll', {}); await Bun.sleep(300); await clickOnly('업무1번');
  say(`조용히 끊김, 다른 기기가 모든 기기에서 로그아웃, 업무를 누름: ${await watch(5000)}`);
});
await scene('겹침', async () => {
  const { account, ids } = await world(); const { edit, id } = await later(ids, account); await openToday(); await (page as any).emulate(1500);
  await page.evaluate('performance.clearResourceTimings()'); await edit('task.update', { id: ids[5], patch: { title: '업무5번 새' } }); await Bun.sleep(200);
  for (const i of [0, 1, 2, 3]) { await clickOnly(`업무${i}번`); await Bun.sleep(150); await page.back(); await Bun.sleep(150); }
  await Bun.sleep(9000); say(`델타(왕복 1.5초)가 도는 중에 업무 넷을 차례로 열었다 닫음: 요청 [${await page.evaluate(`performance.getEntriesByType('resource').filter((r) => r.name.includes('/trpc/')).map((r) => r.name.split('/trpc/')[1].split('?')[0]).join()`)}]`); await (page as any).emulate(0); void id;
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
