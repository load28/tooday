import { back, page, say, setup, tap, teardown, waitFor, web, world } from './world.ts';
await setup();
for (const ms of [100, 400]) {
  await (page as any).emulate(0); const { projectId } = await world(6); await (page as any).emulate(ms);
  await page.open(`${web}/projects/${projectId}`); await waitFor(async () => { if (!(await page.read()).text.includes('업무1번')) throw new Error('x'); }); await Bun.sleep(1000 + ms);
  const times: number[] = []; let calls: string[] = [];
  for (let i = 0; i < 5; i++) { const r = await tap(`업무${i}번`, ms + 500, `이 태스크 삭제`); const first = r.seen.find((s: any) => s.v === `업무${i}번`)?.ms ?? -1; times.push(first); calls = r.calls; await back(`/projects/${projectId}`); }
  say(`프로젝트 → 상세, 지연 ${ms}ms: ${times.sort((a, b) => a - b).join(',')} (마지막의 요청 ${calls})`);
}
await teardown(); process.exit(0);
