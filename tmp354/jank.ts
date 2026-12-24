import { startChrome, waitFor } from './chrome.ts';
const labels = process.argv.slice(2);
const web = 'http://app.tooday.test:3000', api = 'http://api.tooday.test:3002', apiHere = 'http://localhost:3002';
const ok = (u: string) => waitFor(async () => { if (!(await fetch(u)).ok) throw new Error(u); });
Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: 'apps/bff', env: { PATH: process.env.PATH!, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3002', BFF_ALLOWED_ORIGINS: web }, stdout: 'ignore', stderr: 'inherit' });
await ok(`${apiHere}/ready`);
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' }); const page = (await chrome.openPage()) as any; await page.send('Network.enable');
await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.lt=[];new PerformanceObserver(l=>{for(const e of l.getEntries())window.lt.push([Math.round(e.startTime),Math.round(e.duration)])}).observe({type:'longtask',buffered:true});(function w(){const i=document.querySelector('input[name="email"]');if(i&&Object.keys(i).some(k=>k.startsWith('__reactProps')))window.readyAt??=performance.now();else setTimeout(w,5)})();` });
const med = (x: number[]) => [...x].sort((a, b) => a - b)[Math.floor(x.length / 2)]!;
for (const cpu of [1, 6]) for (const l of labels) {
  const p = Bun.spawn(['node', `/tmp/out-${l}/server/index.mjs`], { env: { PATH: process.env.PATH!, PORT: '3000', NODE_ENV: 'production', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: apiHere }, stdout: 'ignore', stderr: 'inherit' }); await ok('http://localhost:3000/robots.txt');
  const r: any = { fcp: [], ready: [], max: [], sum: [], start: [] };
  for (let i = 0; i < 6; i++) { await page.open('about:blank'); await page.send('Network.clearBrowserCache'); await page.send('Emulation.setCPUThrottlingRate', { rate: cpu }); await page.send('Network.emulateNetworkConditions', { offline: false, latency: 60, downloadThroughput: 9 * 125000, uploadThroughput: 94000 });
    await page.open(`${web}/login`); await Bun.sleep(cpu === 1 ? 2500 : 5000);
    const v = await page.evaluate(`({ready:window.readyAt,fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime,lt:window.lt.filter(([s,d])=>s+d>window.readyAt),data:performance.getEntriesByType('resource').find(e=>e.name.includes('signed-in'))?.startTime??0})`) as any;
    if (i === 0) continue; r.fcp.push(v.fcp); r.ready.push(v.ready); r.start.push(v.data); r.max.push(Math.max(0, ...v.lt.map((x: any) => x[1]))); r.sum.push(v.lt.length); if (i === 1) console.log('##', l, cpu, JSON.stringify(v)); }
  console.log(`## 9Mbps CPU ${cpu}배 | ${l} | 첫 그림 ${Math.round(med(r.fcp))} 입력 ${Math.round(med(r.ready))} 미리 받기 시작 ${Math.round(med(r.start))} 그 뒤 긴 작업 최대 ${med(r.max)}ms (${r.max}) 개수 ${r.sum}`);
  p.kill(); await p.exited;
}
await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
for (const l of labels) { const p = Bun.spawn(['node', `/tmp/out-${l}/server/index.mjs`], { env: { PATH: process.env.PATH!, PORT: '3000', NODE_ENV: 'production', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: apiHere }, stdout: 'ignore', stderr: 'inherit' }); await ok('http://localhost:3000/robots.txt');
  for (const on of [false, true]) { await page.open('about:blank'); await page.send('Network.clearBrowserCache'); await page.send('Emulation.setDataSaverOverride', { dataSaverEnabled: on }); await page.open(`${web}/login`); await Bun.sleep(2500); console.log(`## 데이터 절약 ${on} ${l}`, await page.evaluate(`JSON.stringify({save:navigator.connection?.saveData,n:performance.getEntriesByType('resource').filter(e=>e.name.endsWith('.js')).length,js:performance.getEntriesByType('resource').filter(e=>e.name.endsWith('.js')).reduce((s,e)=>s+e.encodedBodySize,0)})`)); }
  p.kill(); await p.exited; }
await chrome.close(); process.exit(0);
