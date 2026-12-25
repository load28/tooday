import { startChrome, waitFor } from '../scripts/chrome.ts';
const web = 'http://app.tooday.test:3000', api = 'http://api.tooday.test:3002', labels = process.argv.slice(2);
const ports = new Map(labels.map((l, i) => [l, 3101 + i]));
for (const [l, port] of ports) Bun.spawn(['node', `/tmp/out-${l}/server/index.mjs`], { env: { PATH: process.env.PATH!, PORT: String(port), NODE_ENV: 'production', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3002' }, stdout: 'ignore', stderr: 'inherit' });
Bun.serve({ port: 3002, hostname: '0.0.0.0', fetch: (r) => new Response(r.method === 'OPTIONS' ? null : JSON.stringify({ result: { data: { user: null } } }), { headers: { 'content-type': 'application/json', 'access-control-allow-origin': web, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'content-type,x-request-id,x-client,trpc-accept' } }) });
for (const port of ports.values()) await waitFor(async () => { if (!(await fetch(`http://localhost:${port}/robots.txt`)).ok) throw new Error('x'); });
let label = labels[0]!, main = '', missing = false, docs: number[] = [];
Bun.serve({ port: 3000, hostname: '0.0.0.0', async fetch(req) {
  const u = new URL(req.url); if (u.pathname === '/login') docs.push(Date.now());
  if (missing && u.pathname === main && docs.length === 1) return new Response('no', { status: 404, headers: { 'cache-control': 'no-store' } });
  return fetch(`http://localhost:${ports.get(label)}${u.pathname}${u.search}`, { headers: req.headers, redirect: 'manual', decompress: false } as any);
} });
const page = (await startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' }).openPage()) as any;
await page.send('Network.enable');
const TAKES = `(()=>{const i=document.querySelector('input[name="email"]');return !!i&&Object.keys(i).some(k=>k.startsWith('__reactProps'))})()`;
const mid = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return `${s[s.length >> 1]} (${s[0]}~${s.at(-1)})`; };
for (const [net, kbps, latency] of [['1.6Mbps/150ms', 1600, 150], ['9Mbps/60ms', 9000, 60]] as const) for (missing of [false, true]) for (const l of labels) {
  label = l; const html = await (await fetch(`http://localhost:${ports.get(l)}/login`)).text(); main = html.match(/<script[^>]*src="([^"]+)"/)![1]!;
  const input: number[] = [], second: number[] = [];
  for (let i = 0; i < 9; i++) {
    await page.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await page.evaluate('try{sessionStorage.clear()}catch{}').catch(() => {}); await page.open('about:blank'); await page.send('Network.clearBrowserCache');
    await page.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput: (kbps * 1000) / 8, uploadThroughput: (kbps * 1000) / 8 });
    docs = []; const t = Date.now(); void page.open(`${web}/login?n=${i}`).catch(() => {});
    let ok = false; while (!ok && Date.now() - t < 9000) { ok = await page.evaluate(TAKES).catch(() => false); if (!ok) await Bun.sleep(10); }
    input.push(ok ? Date.now() - t : 99999); if (docs[1]) second.push(docs[1] - t);
  }
  console.log(`## slow ${net} ${missing ? 'entry-404-first' : 'as-is'} ${l}: input ${mid(input)} second-doc ${second.length ? mid(second) : '-'}`);
}
process.exit(0);
