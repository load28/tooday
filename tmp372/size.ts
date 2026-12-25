import { account, at, cpuMs, mid, pg, RANGE, randomTitle, realTitles, repeated, rssMb } from './lib.ts';
import { startChrome } from './chrome.ts';
console.log('## 서로 다른 글 조각', realTitles.length, '예', realTitles.slice(0, 6).join(' / '), '평균 글자', (realTitles.reduce((s, t) => s + t.length, 0) / realTitles.length).toFixed(1));
Bun.serve({ port: 3000, fetch: () => new Response('<p>x</p>', { headers: { 'content-type': 'text/html' } }) });
const chrome = startChrome({ origins: ['http://localhost:3000'], hostsOnThisMachine: '*.tooday.test' });
const page = (await chrome.openPage()) as any;
await page.send('Network.enable'); await page.open('http://localhost:3000/');
const kinds: [string, (i: number) => string][] = [['저마다 다른 글', (i) => realTitles[i]!], ['일곱 가지 되풀이', (i) => `${repeated[i % 7]} ${(i * 37) % 100}`], ['무작위 한글', randomTitle]];
for (const [kind, title] of kinds) for (const n of kind === '저마다 다른 글' ? [0, 40, 200, 1000, 10000] : [40, 200, 1000]) {
  const me = await account(n, title, n === 10000);
  const url = at('task.snapshot', n === 10000 ? { kind: 'project', projectId: me.ps[0] } : { kind: 'range', ...RANGE });
  const get = async (enc: string) => { const t = performance.now(); const r = await fetch(url, { headers: { ...me.auth, 'accept-encoding': enc }, decompress: false } as any); const b = await r.arrayBuffer(); if (!r.ok) throw new Error(String(r.status)); if ((r.headers.get('content-encoding') ?? 'identity') !== enc) throw new Error('enc'); return [performance.now() - t, b.byteLength] as const; };
  const res: Record<string, { size: number; one: number[]; rps: number[]; cpu: number[] }> = { identity: { size: 0, one: [], rps: [], cpu: [] }, gzip: { size: 0, one: [], rps: [], cpu: [] } };
  const reps = n === 10000 ? 20 : 150;
  for (const enc of ['identity', 'gzip', 'identity', 'gzip', 'gzip', 'identity']) {
    const x = res[enc]!;
    for (let i = 0; i < reps / 5; i++) await get(enc);
    for (let i = 0; i < reps; i++) { const [t, s] = await get(enc); x.one.push(t); x.size = s; }
    const c0 = cpuMs(), t0 = performance.now(), total = reps * 2; let k = 0;
    await Promise.all(Array.from({ length: 4 }, async () => { while (k++ < total) await get(enc); }));
    x.rps.push(total / ((performance.now() - t0) / 1000)); x.cpu.push((cpuMs() - c0) / total);
  }
  for (const [enc, x] of Object.entries(res)) console.log(`## ${kind} ${n}개 ${enc}: ${x.size}바이트 | 한 번 ${mid(x.one).toFixed(2)}ms (p95 ${mid(x.one, 0.95).toFixed(2)}) | 넷이 함께 ${x.rps.map((v) => v.toFixed(0)).join('·')}/초 | BFF CPU ${x.cpu.map((v) => v.toFixed(2)).join('·')}ms/번 | RSS ${rssMb()}MB`);
  if (n && kind === '저마다 다른 글') for (const [name, down, latency] of [['1.6Mbps/150ms', 200000, 150], ['9Mbps/60ms', 1125000, 60], ['망 제한 없음', -1, 0]] as const) {
    await page.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput: down, uploadThroughput: down });
    const got: Record<string, number[]> = { identity: [], gzip: [] };
    for (const enc of ['identity', 'gzip', 'gzip', 'identity']) {
      await page.send('Network.setExtraHTTPHeaders', { headers: { 'accept-encoding': enc } });
      const v = (await page.evaluate(`(async()=>{const o={headers:{authorization:'Bearer ${me.accessToken}'}};const got=[];for(let i=0;i<${n === 10000 ? 4 : 10};i++){const t=performance.now();const r=await fetch(${JSON.stringify(url)},o);if(!r.ok)throw new Error(r.status);const d=await r.json();if(d.result.data.tasks.length!==${n})throw new Error('n '+d.result.data.tasks.length);got.push(performance.now()-t)}return got.slice(1)})()`)) as number[];
      got[enc]!.push(...v);
    }
    console.log(`## Chrome ${name} ${n}개: 그대로 ${mid(got.identity!).toFixed(0)}ms (${Math.min(...got.identity!).toFixed(0)}~${Math.max(...got.identity!).toFixed(0)}) → 압축 ${mid(got.gzip!).toFixed(0)}ms (${Math.min(...got.gzip!).toFixed(0)}~${Math.max(...got.gzip!).toFixed(0)})`);
  }
}
await pg.close(); process.exit(0);
