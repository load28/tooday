import { builds, names, start, waitFor, type Build } from './servers.ts';
const N = +(process.argv[2] ?? 15);
const { chrome, page } = await start();
await page.send('Network.enable');
await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(function p(){const i=document.querySelector('input[name=email]');if(i&&Object.keys(i).some(k=>k.startsWith('__reactProps')))window.ready=performance.now();else setTimeout(p,1)})()` });
const nets = { '1.6Mbps 150ms': [150, 200_000, 1], '1.6Mbps 150ms CPU 4배': [150, 200_000, 4], '9Mbps 60ms': [60, 1_125_000, 1], '제한 없음 CPU 4배': [0, -1, 4] } as const;
for (const [name, [latency, thr, cpu]] of Object.entries(nets)) {
  const got: Record<Build, { t: number; fcp: number; js: number; n: number }[]> = { main: [], T352: [] };
  await page.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput: thr, uploadThroughput: thr });
  await page.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  for (let i = -1; i < N; i++) for (const b of i % 2 ? names : [...names].reverse()) {
    await page.send('Network.clearBrowserCache'); await page.open('about:blank'); await page.open(builds[b] + '/login');
    const t = await waitFor(async () => { const r = await page.evaluate('window.ready'); if (!r) throw new Error('x'); return r as number; });
    await Bun.sleep(300);
    const r = (await page.evaluate(`(()=>{const js=performance.getEntriesByType('resource').filter(e=>/\\.js(\\?|$)/.test(e.name));return {fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime??0,js:js.reduce((s,e)=>s+e.encodedBodySize,0),n:js.length}})()`)) as any;
    if (i >= 0) got[b].push({ t, ...r });
  }
  const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
  for (const b of names) { const ts = got[b].map((g) => g.t); console.log(`## ${name} ${b}: 입력 받음 ${med(ts).toFixed(0)} (${Math.min(...ts).toFixed(0)}~${Math.max(...ts).toFixed(0)}) 첫 그림 ${med(got[b].map((g) => g.fcp)).toFixed(0)} JS ${[...new Set(got[b].map((g) => g.js + '/' + g.n))].join(',')}`); }
  const d = got.main.map((m, i) => m.t - got.T352[i]!.t); console.log(`   짝 차이 가운데 ${med(d).toFixed(1)} 더 빠른 횟수 ${d.filter((x) => x > 0).length}/${N}`);
}
await chrome.close(); process.exit(0);
