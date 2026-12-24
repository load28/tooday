import { RedisClient } from 'bun';
import { startChrome, waitFor } from './chrome.ts';
const [mode, ...labels] = process.argv.slice(2) as [string, ...string[]];
const split = mode.endsWith('prod');
const web = split ? 'http://app.tooday.test:3000' : 'http://localhost:3000', api = split ? 'http://api.tooday.test:3002' : 'http://localhost:3002', apiHere = 'http://localhost:3002';
const med = (x: number[]) => [...x].sort((a, b) => a - b)[Math.floor(x.length / 2)]!;
const ok = (u: string) => waitFor(async () => { if (!(await fetch(u)).ok) throw new Error(u); });
Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: 'apps/bff', env: { PATH: process.env.PATH!, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3002', BFF_ALLOWED_ORIGINS: web }, stdout: 'ignore', stderr: 'inherit' });
await ok(`${apiHere}/ready`);
const redis = new RedisClient(process.env.REDIS_TEST_URL);
const serve = async (l: string) => { const p = Bun.spawn(['node', `/tmp/out-${l}/server/index.mjs`], { env: { PATH: process.env.PATH!, PORT: '3000', NODE_ENV: 'production', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: apiHere }, stdout: 'ignore', stderr: 'inherit' }); await ok(`http://localhost:3000/robots.txt`); return p; };
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const page = (await chrome.openPage()) as any;
await page.send('Network.enable');
const READY = `(function w(){const i=location.pathname==='/login'?document.querySelector('input[name="email"]'):[...document.querySelectorAll('button')].find(b=>b.innerText.includes('프로젝트'));if(i&&Object.keys(i).some(k=>k.startsWith('__reactProps')))window.readyAt??=performance.now();else setTimeout(w,5)})();
(function t(){if(window.pressedAt&&location.pathname==='/today'&&document.body.innerText.includes('인사이트'))window.todayAt??=performance.now();else setTimeout(t,5)})();`;
await page.send('Page.addScriptToEvaluateOnNewDocument', { source: READY });
const account = { email: `${crypto.randomUUID()}@tooday.app`, password: 'tooday-pass-123-xyz', name: '하나' };
await fetch(`${apiHere}/trpc/auth.signup`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native' }, body: JSON.stringify(account) }).then((r) => console.log('가입', r.status));
const NETS = { slow: ['1.6Mbps/150ms', 1.6, 150], mid: ['9Mbps/60ms', 9, 60], free: ['제한 없음', 0, 0] } as const;
const [net, what] = mode.split('-') as [keyof typeof NETS, string]; const [name, mbps, rtt] = NETS[net];
const limit = (on: boolean) => page.send('Network.emulateNetworkConditions', { offline: false, latency: on ? rtt : 0, downloadThroughput: on && mbps ? mbps * 125_000 : -1, uploadThroughput: on && mbps ? 94_000 : -1 });
const inApp = ['app', 'prod', 'root', 'rootprod'].includes(what), anon = what === 'anon' || what === 'anonprod';
const start = inApp ? (what.startsWith('root') ? '/' : '/today') : anon ? '/' : '/login';
const JS = `performance.getEntriesByType('resource').filter(e=>e.name.endsWith('.js'))`;
const got: Record<string, Record<string, number[]>> = {};
const push = (l: string, k: string, v: number) => ((got[l] ??= {})[k] ??= []).push(v);
for (let round = 0; round < 3; round++) for (const l of labels) {
  const p = await serve(l);
  for (let i = 0; i < 4; i++) {
    await redis.send('FLUSHDB', []); await page.open('about:blank'); await page.send('Network.clearBrowserCookies'); await page.send('Network.clearBrowserCache');
    if (inApp) { await limit(false); const r = await fetch(`${apiHere}/trpc/auth.login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: web }, body: JSON.stringify({ email: account.email, password: account.password }) }); for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const [n, v] = [kv!.slice(0, kv!.indexOf('=')), kv!.slice(kv!.indexOf('=') + 1)]; await page.send('Network.setCookie', { name: n, value: v, url: api, httpOnly: true }); } }
    await limit(true);
    await page.open(`${web}${start}`);
    const ready = await waitFor(async () => { const v = await page.evaluate(`window.readyAt && {ready:window.readyAt,path:location.pathname,js:${JS}.filter(e=>e.responseEnd<=window.readyAt).reduce((s,e)=>s+e.encodedBodySize,0),n:${JS}.filter(e=>e.responseEnd<=window.readyAt).length}`); if (!v) throw new Error('no'); return v; }, 60_000) as any;
    if (!inApp ? ready.path !== '/login' : ready.path !== '/today') throw new Error(JSON.stringify(ready));
    if (i > 0) { push(l, '입력을 받음', ready.ready); push(l, 'JS 바이트', ready.js); push(l, 'JS 파일', ready.n); if (round === 0 && i === 1) console.log('##', l, 'files', await page.evaluate(`JSON.stringify(${JS}.map(e=>[e.name.split('/').pop(),Math.round(e.startTime),Math.round(e.responseEnd),e.initiatorType]))`)); if (round === 0 && i === 1) console.log('##', l, 'preload', await page.evaluate(`[...document.querySelectorAll('link[rel=modulepreload]')].map(e=>e.href.split('/').pop()).join(' ')`)); }
    if (inApp || anon) continue;
    if (what === 'later') await Bun.sleep(5000);
    await page.type('email', account.email); await page.type('password', account.password);
    await waitFor(async () => { if (!(await page.evaluate(`(()=>{const b=document.querySelector('button[type="submit"]');if(b.disabled)return false;window.pressedAt=performance.now();b.click();return true})()`))) throw new Error('disabled'); });
    const t = await waitFor(async () => { const v = await page.evaluate(`window.todayAt && window.todayAt-window.pressedAt`); if (!v) throw new Error('no today ' + (await page.read()).text.slice(0, 100)); return v; }, 60_000) as number;
    if (i > 0) push(l, '누른 뒤 오늘 화면까지', t);
  }
  p.kill(); await p.exited;
}
for (const l of labels) for (const [k, v] of Object.entries(got[l]!)) console.log(`## ${name} ${what} | ${l} | ${k} 가운데 ${Math.round(med(v))} (${Math.round(Math.min(...v))}~${Math.round(Math.max(...v))}) n=${v.length}`);
await chrome.close(); process.exit(0);
