import { gunzipSync, brotliDecompressSync, gzipSync, brotliCompressSync, constants } from 'node:zlib';
import { startChrome, waitFor } from './chrome.ts';
const med = (x: number[]) => Math.round([...x].sort((a, b) => a - b)[Math.floor(x.length / 2)]!);
Bun.serve({ port: 3002, fetch: (r) => r.method === 'OPTIONS' ? new Response(null, { status: 204, headers: { 'access-control-allow-origin': 'http://localhost:3000', 'access-control-allow-credentials': 'true', 'access-control-allow-headers': '*' } }) : Response.json({ result: { data: { user: null } } }, { headers: { 'access-control-allow-origin': 'http://localhost:3000', 'access-control-allow-credentials': 'true' } }) });
const serve = async (dir: string) => {
  const p = Bun.spawn(['node', `${dir}/server/index.mjs`], { env: { PATH: process.env.PATH!, PORT: '3000', NODE_ENV: 'production', BFF_PUBLIC_URL: 'http://localhost:3002', BFF_INTERNAL_URL: 'http://localhost:3002' }, stdout: 'ignore', stderr: 'inherit' });
  await waitFor(async () => { if (!(await fetch('http://localhost:3000/robots.txt')).ok) throw new Error('no'); }); return p;
};
const cpuMs = async (pid: number) => { const f = (await Bun.file(`/proc/${pid}/stat`).text()).split(') ')[1]!.split(' '); return (Number(f[11]) + Number(f[12])) * 10; };
const chrome = startChrome({ origins: ['http://localhost:3000'], hostsOnThisMachine: 'nothing.test' });
const page = await chrome.openPage() as any;
await page.send('Network.enable');
await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(function w(){const i=document.querySelector('input[name="email"]');if(i&&Object.keys(i).some(k=>k.startsWith('__reactProps')))window.readyAt=performance.now();else setTimeout(w,5)})()` });
for (const [label, dir] of [['main', '/tmp/out-main'], ['T346', '/tmp/out-T346'], ['main 다시', '/tmp/out-main'], ['T346 다시', '/tmp/out-T346']] as const) {
  const p = await serve(dir);
  for (const [net, mbps, rtt] of [['1.6Mbps/150ms', 1.6, 150], ['9Mbps/60ms', 9, 60], ['제한 없음', 0, 0]] as const) {
    const fcp: number[] = [], ready: number[] = [], bytes: number[] = [];
    for (let i = 0; i < (label.includes('다시') ? 3 : 5); i++) {
      await page.send('Network.clearBrowserCache'); await page.send('Network.setCacheDisabled', { cacheDisabled: true });
      await page.send('Network.emulateNetworkConditions', { offline: false, latency: rtt, downloadThroughput: mbps ? mbps * 125_000 : -1, uploadThroughput: mbps ? 94_000 : -1 });
      await page.open('http://localhost:3000/login');
      const r = await waitFor(async () => { const v = await page.evaluate(`window.readyAt ? ({ready: window.readyAt, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime, b: performance.getEntriesByType('resource').reduce((s,e)=>s+e.transferSize,0)}) : null`); if (!v || !v.fcp) throw new Error('not yet'); return v; }, 60_000) as any;
      fcp.push(r.fcp); ready.push(r.ready); bytes.push(r.b);
    }
    console.log(`## ${label} | ${net} | 첫 그림 ${med(fcp)}ms | 입력을 받음 ${med(ready)}ms (${Math.min(...ready).toFixed(0)}~${Math.max(...ready).toFixed(0)}) | 받은 바이트 ${med(bytes)}`);
  }
  if (!label.includes('다시')) {
    const html = await (await fetch('http://localhost:3000/login')).text();
    const assets = [...new Set([...html.matchAll(/\/assets\/[^"')]+\.(?:js|css)/g)].map((m) => m[0]))];
    const big = assets.find((a) => /index-.*\.js/.test(a))!;
    const raw = Buffer.from(await (await fetch(`http://localhost:3000${big}`, { headers: { 'accept-encoding': 'identity' }, decompress: false } as any)).arrayBuffer());
    for (const ae of ['', 'identity', 'gzip', 'br', 'gzip, deflate, br, zstd', 'gzip;q=1, br;q=0.5', 'br;q=0, gzip', 'deflate']) {
      const r = await fetch(`http://localhost:3000${big}`, { headers: { 'accept-encoding': ae }, decompress: false } as any);
      const b = Buffer.from(await r.arrayBuffer()); const ce = r.headers.get('content-encoding');
      const plain = ce === 'br' ? brotliDecompressSync(b) : ce === 'gzip' ? gunzipSync(b) : b;
      const again = await fetch(`http://localhost:3000${big}`, { headers: { 'accept-encoding': ae, 'if-none-match': r.headers.get('etag')! }, decompress: false } as any);
      console.log(`## ${label} AE[${ae}] ${r.status} CE=${ce} CL=${r.headers.get('content-length')} 실제 ${b.length} 풀면 같음 ${plain.equals(raw)} vary=${r.headers.get('vary')} cc=${r.headers.get('cache-control')} ct=${r.headers.get('content-type')} nosniff=${r.headers.get('x-content-type-options')} etag=${r.headers.get('etag')?.slice(0, 14)} 다시=${again.status}`);
    }
    for (const f of [...assets, '/robots.txt', '/manifest.json', '/favicon.ico']) { const r = await fetch(`http://localhost:3000${f}`, { headers: { 'accept-encoding': 'gzip, br' }, decompress: false } as any); console.log(`## ${label} ${f} ${r.status} CE=${r.headers.get('content-encoding')} ${(await r.arrayBuffer()).byteLength}`); }
    const doc = await fetch('http://localhost:3000/login', { headers: { 'accept-encoding': 'gzip, br' }, decompress: false } as any); console.log(`## ${label} 문서 CE=${doc.headers.get('content-encoding')} ${(await doc.arrayBuffer()).byteLength}바이트`);
    const c0 = await cpuMs(p.pid), t0 = performance.now(); const R = 1000;
    for (let i = 0; i < R; i += 20) await Promise.all(Array.from({ length: 20 }, async () => (await fetch(`http://localhost:3000${big}`, { headers: { 'accept-encoding': 'gzip, br' }, decompress: false } as any)).arrayBuffer()));
    console.log(`## ${label} 큰 JS ${R}번: 벽시계 ${Math.round(performance.now() - t0)}ms, 웹 서버 CPU ${((await cpuMs(p.pid)) - c0) / R}ms/번`);
    if (label === 'main') { const time = (f: () => Uint8Array) => { f(); const t = performance.now(); let n = 0; for (let i = 0; i < 5; i++) n = f().length; return `${((performance.now() - t) / 5).toFixed(1)}ms ${n}바이트`; };
      console.log(`## 요청마다 압축한다면: gzip6 ${time(() => gzipSync(raw, { level: 6 }))}, br4 ${time(() => brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }))}, br11 ${time(() => brotliCompressSync(raw))}`); }
  }
  p.kill(); await p.exited;
}
await chrome.close(); process.exit(0);
