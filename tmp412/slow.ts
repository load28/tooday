import { asked, refused, BTN, bff, net, openToday, other, page, press, row, say, setup, signup, sql, tap, teardown, waitFor, web, world } from './world.ts';
const clickOnly = (title: string) => page.evaluate(`{ const e = [...document.querySelectorAll('button')].filter((b) => b.innerText.includes('${title}')).at(-1); setTimeout(() => e.click()); }`);
const watch = async (ms: number) => { const seen: string[] = []; const t0 = Date.now(); let last = ''; while (Date.now() - t0 < ms) { try { const { path, text } = await page.read(); const v = `${path.replace(/[0-9a-f-]{36}/, 'ID')} "${text.replace(/\s+/g, ' ').slice(0, 70)}"`; if (last !== v) { last = v; seen.push(`${Date.now() - t0}ms ${v}`); } } catch {} await Bun.sleep(15); } return seen.join(' → '); };
const count = () => { const c: Record<string, number> = {}; for (const a of asked) c[a] = (c[a] ?? 0) + 1; return JSON.stringify(c); };
const stop = () => bff.kill('SIGSTOP'); const go = () => bff.kill('SIGCONT');
const delay = (ms: number) => (page as any).emulate(ms);
const limit = <T,>(p: Promise<T>, ms: number) => Promise.race([p, Bun.sleep(ms).then(() => { throw new Error('시간 초과'); })]);
async function scene(name: string, run: () => Promise<void>) { net.dropChanges = false; try { await limit(run(), 45_000); } catch (e) { say(`${name} 실패 ${e} ${JSON.stringify((await page.read().catch(() => ({ text: '' }))).text.slice(0, 200))}`); } go(); await delay(0).catch(() => {}); await Bun.sleep(500); }
await setup();
await scene('계정 3초', async () => {
  const { ids } = await world(); await openToday(); await tap('업무0번', 800); await page.back(); await Bun.sleep(500); await signup(); await delay(3000); asked.length = 0; refused.length = 0; await clickOnly('업무1번');
  const saving = (async () => { await Bun.sleep(400); try { await page.evaluate(`(() => { const e = ${BTN('할 일')}; if (!location.pathname.startsWith('/tasks/')) throw new Error('목록'); e.click(); })()`); await Bun.sleep(300); await press('완료'); return '눌렀음';  } catch (e) { return `못 누름 ${String(e).slice(0, 40)}`; } })();
  say(`계정이 바뀜, 왕복 3초: ${await watch(16_000)} | 답 전에 완료로 저장: ${await limit(saving, 1000).catch(String)}, 요청 ${count()} 거절 ${refused.join()} DB ${await row(ids[1] ?? '')}`);
});
if (false) await scene('계정 답 없음', async () => {
  await world(); await openToday(); await signup(); stop(); asked.length = 0; await clickOnly('업무1번');
  say(`계정이 바뀜, BFF가 답하지 않음 40초: ${await watch(40_000)} 요청 ${count()}`); go(); say(`  BFF가 다시 답함: ${await watch(35_000)}`);
});
if (false) await scene('세션 답 없음', async () => {
  const { account } = await world(); const edit = await other(account); await openToday(); net.muteSse(); await edit('auth.logoutAll', {}); stop(); await clickOnly('업무1번');
  say(`세션이 끝남, BFF가 답하지 않음 12초: ${await watch(12_000)}`); go(); say(`  BFF가 다시 답함: ${await watch(8_000)}`);
});
if (false) await scene('지워짐 1초', async () => {
  const { account, ids } = await world(); const edit = await other(account); await openToday(); net.muteSse(); await edit('task.delete', { id: ids[1] }); await delay(1000); await clickOnly('업무1번');
  say(`신호 없이 지워짐, 왕복 1초: ${await watch(5000)}`);
});
await scene('제목 덮기', async () => {
  const { account, ids } = await world(); const edit = await other(account); await openToday(); net.muteSse(); await edit('task.update', { id: ids[1], patch: { title: '남의 제목', status: 'doing', durationMin: 90 } }); await delay(3000);
  const r = await tap('업무1번', 300); if (r.opened === null) { say('제목 덮기: 1초 안에 안 열림(main)'); await Bun.sleep(8000); return; }
  await page.evaluate(`(() => { const i = document.querySelector('input'); i.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i, i.value + ' 준비'); i.dispatchEvent(new Event('input',{bubbles:true})); setTimeout(() => i.dispatchEvent(new FocusEvent('focusout',{bubbles:true})), 100); })()`);
  await Bun.sleep(12_000); say(`신호 없이 제목·상태·길이가 바뀜, 왕복 3초, 답 전에 제목 끝에 덧붙임: DB ${await row(ids[1] ?? '')} 화면 ${await page.evaluate(`document.querySelector('input')?.value`)}`);
});
await scene('제목 되돌림', async () => {
  const { account, ids } = await world(); const edit = await other(account); await openToday(); net.muteSse(); await edit('task.update', { id: ids[1], patch: { title: '남의 제목' } }); await delay(2000);
  const r = await tap('업무1번', 300); if (r.opened === null) { say('제목 되돌림: 안 열림(main)'); await Bun.sleep(6000); return; }
  const type = (v: string) => page.evaluate(`(() => { const i = document.querySelector('input'); i.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i, ${JSON.stringify(v)}); i.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await type('업무1번x'); await type('업무1번'); await Bun.sleep(4000); await page.evaluate(`document.querySelector('input').dispatchEvent(new FocusEvent('focusout',{bubbles:true}))`); await Bun.sleep(6000);
  say(`답 전에 제목을 고쳤다 되돌려 두고, 답이 온 뒤 칸을 나감: DB ${await row(ids[1] ?? '')}`);
});
if (false) await scene('BFF 멈춤, 여럿', async () => {
  await world(); await openToday(); stop(); asked.length = 0; const notices: string[] = []; const t0 = Date.now(); const opened: unknown[] = [];
  for (const i of [0, 1, 2, 3, 4]) { const r = await tap(`업무${i}번`, 400).catch((e) => ({ opened: String(e).slice(0, 60) })); opened.push(r.opened ?? null); await page.back(); await Bun.sleep(500); }
  while (Date.now() - t0 < 75_000) { const on = (await page.read()).text.includes('최신'); const v = on ? '알림' : '없음'; if (notices.at(-1)?.split(' ')[1] !== v) notices.push(`${((Date.now() - t0) / 1000).toFixed(1)}초 ${v}`); await Bun.sleep(200); }
  say(`BFF가 답하지 않음, 다섯을 차례로 엶: 열림 ${JSON.stringify(opened)} 75초 동안 요청 ${count()} 알림 ${notices.join(' → ')} 화면 "${(await page.read()).text.replace(/\s+/g, ' ').slice(0, 120)}"`);
  go(); await Bun.sleep(40_000); say(`  다시 답한 뒤 40초: 요청 ${count()} "${(await page.read()).text.replace(/\s+/g, ' ').slice(0, 80)}"`);
});
if (false) await scene('주소와 새로고침', async () => {
  const { ids } = await world(); await openToday(); await tap('업무1번', 800); asked.length = 0; await page.open(`${web}/tasks/${ids[1]}`); await Bun.sleep(2500);
  say(`상세에서 새로 고침: 제목 ${await page.evaluate(`document.querySelector('input')?.value`)} 브라우저 요청 ${count()}`);
  await page.open(`${web}/tasks/${crypto.randomUUID()}`); await Bun.sleep(1500); say(`없는 업무 주소: "${(await page.read()).text.replace(/\s+/g, ' ').slice(0, 80)}"`);
});
void sql; void waitFor; await teardown(); process.exit(0);
