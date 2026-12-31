import { test } from 'bun:test';
import { gate, press, sees, V, w, waitFor, world } from './base.ts';
const counts = () => { const m: Record<string, number> = {}; for (const s of gate.seen) if (s.side === 'api') { const k = `${s.method} ${s.path}`; m[k] = (m[k] ?? 0) + 1; } return JSON.stringify(m); };
test('사전 요청', async () => {
  await world(3);
  await w.page.send('Network.enable');
  for (const latency of [0, 150]) {
    await w.page.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput: -1, uploadThroughput: -1 });
    await Bun.sleep(500); gate.seen.length = 0;
    const took: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      await Bun.sleep(5_600); await w.page.evaluate('performance.clearResourceTimings()');
      await w.page.evaluate(`document.querySelector('button[aria-pressed]').click()`);
      took.push(await waitFor(async () => { const d = await w.page.evaluate(`(() => { const e = performance.getEntriesByType('resource').filter(({ name }) => name.includes('/trpc/task.update')).at(-1); return e && e.duration; })()`); if (!d) throw new Error('x'); return d; }));
    }
    console.log(`M|${V} 지연 ${latency}ms, 5.6초 간격 체크 5번: 저장 ${took.map(Math.round).join('/')}ms, ${counts()}`);
  }
  await w.page.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  gate.seen.length = 0; await press('업무 1'); await sees('이 태스크 삭제'); await Bun.sleep(500); console.log(`M|${V} 상세 열기: ${counts()}`);
}, 100_000);
