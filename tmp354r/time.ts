import { startChrome, waitFor } from './chrome.ts';
const [n, ...labels] = process.argv.slice(2) as [string, ...string[]];
const web = 'http://app.tooday.test:3000', api = 'http://api.tooday.test:3002', here = 'http://localhost:3002';
const ok = (u: string) => waitFor(async () => { if (!(await fetch(u)).ok) throw new Error(u); });
Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: 'apps/bff', env: { PATH: process.env.PATH!, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3002', BFF_ALLOWED_ORIGINS: web }, stdout: 'ignore', stderr: 'inherit' });
await ok(`${here}/ready`); const redis = new Bun.RedisClient(process.env.REDIS_TEST_URL);
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const page = (await chrome.openPage()) as any; await page.send('Network.enable');
await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(function look(){const has=(e)=>e&&Object.keys(e).some((k)=>k.startsWith('__reactProps'));if(!window.loginAt&&has(document.querySelector('input[name=email]')))window.loginAt=performance.now();if(!window.todayAt&&document.body?.innerText.includes('업무하나')&&[...document.querySelectorAll('a,button')].some(has))window.todayAt=performance.now();requestAnimationFrame(look)})()` });
const A = { email: `${crypto.randomUUID()}@tooday.app`, password: 'tooday-pass-123-xyz', name: '하나' };
const post = (p: string, body: object, h = {}) => fetch(`${here}/trpc/${p}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native', ...h }, body: JSON.stringify(body) });
{ const r = (await (await post('auth.signup', A)).json()) as any; await post('task.create', { id: crypto.randomUUID(), title: '업무하나', projectId: null, date: new Date().toISOString().slice(0, 10), startAt: '09:00', durationMin: 30 }, { authorization: `Bearer ${r.result.data.accessToken}` }); }
const cookieLogin = async () => { const r = await fetch(`${here}/trpc/auth.login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: web }, body: JSON.stringify({ email: A.email, password: A.password }) }); for (const c of r.headers.getSetCookie()) { const kv = c.split(';')[0]!; await page.send('Network.setCookie', { name: kv.slice(0, kv.indexOf('=')), value: kv.slice(kv.indexOf('=') + 1), url: api, httpOnly: true }); } };
const got: Record<string, number[]> = {};
for (let i = 0; i < +n; i++) for (const l of labels) {
  const p = Bun.spawn(['node', `/tmp/out-${l}/server/index.mjs`], { env: { PATH: process.env.PATH!, PORT: '3000', NODE_ENV: 'production', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: here }, stdout: 'ignore', stderr: 'ignore' }); await ok('http://localhost:3000/login');
  for (const [name, path, inn, key] of [['로그인 화면', '/login', false, 'loginAt'], ['익명 /', '/', false, 'loginAt'], ['로그인한 /', '/', true, 'todayAt'], ['로그인한 /today', '/today', true, 'todayAt']] as const) {
    await redis.send('FLUSHDB', []); await page.open('about:blank'); await page.send('Network.clearBrowserCookies'); await page.send('Network.clearBrowserCache'); if (inn) await cookieLogin();
    await page.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 200000, uploadThroughput: 93750 });
    await page.open(`${web}${path}`); const at = await waitFor(async () => { const v = await page.evaluate(`window.${key}`); if (!v) throw new Error(name); return v as number; });
    await page.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); (got[`${name} | ${l}`] ??= []).push(at);
  }
  p.kill(); await p.exited;
}
for (const [k, v] of Object.entries(got).sort()) { v.sort((a, b) => a - b); console.log(`## ${k} | 가운데 ${Math.round(v[v.length >> 1]!)} (${Math.round(v[0]!)}~${Math.round(v.at(-1)!)}) n=${v.length}`); }
await chrome.close(); process.exit(0);
