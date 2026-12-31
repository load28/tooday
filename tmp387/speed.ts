import { back, bff, openToday, page, say, setup, startBff, tap, teardown, waitFor, web, world } from './world.ts';
const p = () => page as any;
const latency = (ms: number) => p().emulate(ms);
const mid = (a: number[]) => a.sort((x, y) => x - y);
await setup();
for (const ms of [0, 100, 400]) {
  try {
    await latency(0); const { projectId } = await world(8); await latency(ms); await openToday();
    const times: number[] = []; let calls: string[] = [];
    for (let i = 0; i < 7; i++) { const r = await tap(`업무${i}번`, ms + 500); times.push(r.opened ?? -1); calls = r.calls; await back(); }
    say(`오늘 → 상세, 지연 ${ms}ms: ${mid(times).join(',')} (마지막의 요청 ${calls})`);
    const again = await tap('업무1번', ms + 500); say(`  이미 연 업무를 다시: ${again.opened}ms 요청 [${again.calls}]`); await back();
    await page.open(`${web}/projects/${projectId}`); await waitFor(async () => { if (!(await page.read()).text.includes('업무1번')) throw new Error('x'); }); await Bun.sleep(1000 + ms);
    const board: number[] = []; for (let i = 0; i < 5; i++) { const r = await tap(`업무${i}번`, ms + 500); board.push(r.opened ?? -1); await back(`/projects/${projectId}`); }
    say(`프로젝트 → 상세, 지연 ${ms}ms: ${mid(board).join(',')}`);
  } catch (e) { say(`지연 ${ms} 실패 ${e}`); }
}
await latency(0);
for (const [name, sig] of [['멈춤', 'SIGSTOP'], ['내려감', 'SIGKILL']] as const) {
  try {
    await world(4); await openToday(); await tap('업무0번', 800); await back();
    bff.kill(sig); await Bun.sleep(300);
    const r = await tap('업무2번', 8000); say(`BFF ${name}: 열림 ${r.opened}ms, 8초 뒤 화면 ${r.path} "${r.text}"`);
    if (sig === 'SIGSTOP') { await Bun.sleep(26_000); const s = await page.read(); say(`  멈춘 채 34초 뒤 ${s.path} "${s.text.replace(/\s+/g, ' ').slice(0, 160)}" errors ${JSON.stringify(s.errors)}`); bff.kill('SIGCONT'); await Bun.sleep(3000); }
    else { const s = await page.read(); say(`  errors ${JSON.stringify(s.errors)}`); await startBff(); }
  } catch (e) { say(`${name} 실패 ${e}`); bff.kill('SIGCONT'); }
}
await teardown(); process.exit(0);
