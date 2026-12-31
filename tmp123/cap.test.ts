import { test } from 'bun:test';
import { gate, post, sees, V, w, world } from './base.ts';
test('가득 찬 Pod', async () => {
  const r = await fetch('http://localhost:4103/trpc/auth.signup', { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native' }, body: JSON.stringify({ email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '둘' }) });
  const body: any = await r.json(); const token = body.result?.data?.accessToken ?? body.result?.data?.json?.accessToken;
  console.log('M| 자리 주인', r.status, typeof token);
  const stop = new AbortController();
  const held = await fetch(`http://localhost:4103/sync/events?connection=${crypto.randomUUID()}`, { headers: { authorization: `Bearer ${token}` }, signal: stop.signal });
  const first = new TextDecoder().decode((await held.body!.getReader().read()).value); const probe = await (await fetch(`http://localhost:4103/sync/events?connection=${crypto.randomUUID()}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(3000) })).text().catch((e) => String(e)); console.log('M| 자리 주인 SSE', held.status, JSON.stringify(first), JSON.stringify(probe));
  const { ids } = await world();
  const errors = [...(await w.page.read()).errors];
  for (let i = 1; i <= 3; i += 1) { await Bun.sleep(3000 + i * 4000); const t = performance.now(); await post('task.update', { id: ids[0], patch: { title: `바뀜${i}번` } }); await sees(`바뀜${i}번`, 70_000); console.log(`M|${V} 자리가 없을 때 다른 곳의 변경이 보이기까지 ${((performance.now() - t) / 1000).toFixed(1)}초`); }
  const sse = gate.seen.filter((s) => s.side === 'api' && s.path.endsWith('/sync/events') && s.method === 'GET').map((s) => s.at);
  console.log('M| SSE 간격(초)', sse.slice(1).map((at, i) => ((at - sse[i]!) / 1000).toFixed(1)).join(' '), '| changes', gate.seen.filter((s) => s.path.endsWith('task.changes') && s.method === 'GET').length, '| 갱신', gate.seen.filter((s) => s.path.endsWith('auth.refresh')).length, '| 오류', errors.length);
  const c: Record<string, number> = {}; for (const x of gate.seen) { const k = `${x.side} ${x.method} ${x.path}`; c[k] = (c[k] ?? 0) + 1; } console.log('M|', JSON.stringify(c));
  stop.abort(); await Bun.sleep(60_000);
  for (let i = 4; i <= 5; i += 1) { const t = performance.now(); await post('task.update', { id: ids[0], patch: { title: `바뀜${i}번` } }); await sees(`바뀜${i}번`, 70_000); console.log(`M|${V} 자리가 난 뒤 변경이 보이기까지 ${((performance.now() - t) / 1000).toFixed(2)}초`); }
}, 400_000);
