import { test } from 'bun:test';
import { gate, V, w, waitFor, world } from './base.ts';
const counts = () => { const m: Record<string, number> = {}; for (const s of gate.seen) { const k = `${s.method} ${s.path.replace(/=[^&]+/g, '=…')} ${s.status}`; m[k] = (m[k] ?? 0) + 1; } return JSON.stringify(m); };
test('저장', async () => {
  await world(3);
  await w.page.send('Network.enable');
  for (const latency of [0, 150]) {
    gate.delay = latency; await Bun.sleep(500); gate.seen.length = 0;
    const took: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      await Bun.sleep(5_600); await w.page.evaluate('performance.clearResourceTimings()');
      await w.page.evaluate(`document.querySelector('button[aria-pressed]').click()`);
      took.push(await waitFor(async () => { const d = await w.page.evaluate(`performance.getEntriesByType('resource').filter(({ name }) => name.includes('/trpc/task.update')).at(-1)?.duration`); if (!d) throw new Error('x'); return d; }));
    }
    console.log(`M|${V} 늦춤 ${latency}ms, 5.6초 간격 다섯 번: ${took.map(Math.round).join('/')}ms, ${counts()}`);
  }
}, 120_000);
