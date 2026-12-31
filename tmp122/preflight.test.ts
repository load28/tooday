import { test } from 'bun:test';
import { gate, press, sees, V, w, waitFor, world } from './base.ts';
const counts = () => { const m: Record<string, number> = {}; for (const s of gate.seen) if (s.side === 'api') { const k = `${s.method} ${s.path}`; m[k] = (m[k] ?? 0) + 1; } return JSON.stringify(m); };
test('사전 요청', async () => {
  await world(3);
  await w.page.send('Network.enable');
  for (const latency of [0, 150]) {
    gate.delay = latency;
    await Bun.sleep(500); gate.seen.length = 0;
    const took: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      await Bun.sleep(5_600); await w.page.evaluate('performance.clearResourceTimings()');
      await w.page.evaluate(`document.querySelector('button[aria-pressed]').click()`);
      took.push(await waitFor(async () => { const d = await w.page.evaluate(`(() => { const e = performance.getEntriesByType('resource').filter(({ name }) => name.includes('/trpc/task.update')).at(-1); return e && e.duration; })()`); if (!d) throw new Error('x'); return d; }));
    }
    console.log(`M|${V} 왕복 ${latency}ms, 5.6초 간격 체크 5번: 저장 ${took.map(Math.round).join('/')}ms, ${counts()}`);
  }
  gate.delay = 0;
  gate.seen.length = 0; await press('업무 1'); await sees('이 태스크 삭제'); await Bun.sleep(500); console.log(`M|${V} 상세 열기: ${counts()}`);
  gate.seen.length = 0; await w.page.open('about:blank'); await w.page.open('http://app.tooday.test:4100/today'); await sees('업무 0'); await Bun.sleep(800); await w.page.evaluate(`document.querySelector('button[aria-pressed]').click()`); await Bun.sleep(800); console.log(`M|${V} 새로 연 뒤 체크 하나: ${counts()}`);
}, 100_000);
