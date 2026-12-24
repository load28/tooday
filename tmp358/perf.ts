import { join } from 'node:path';
import { startChrome, waitFor } from './chrome.ts';
const hosts = process.argv[2] === 'same' ? ['localhost', 'localhost'] : ['app.tooday.test', 'api.tooday.test'];
const N = Number(process.argv[3] ?? 5);
const repo = join(import.meta.dir, '..');
const stops: (() => unknown)[] = [];
async function start(command: string[], cwd: string, env: Record<string, string>, readyUrl: string) {
  const s = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH!, ...env }, stdout: 'ignore', stderr: 'inherit' });
  stops.push(() => s.kill());
  await waitFor(async () => { if (!(await fetch(readyUrl)).ok) throw new Error('x'); });
}
const webs = { main: 4101, t358: 4102 } as const;
const api = `http://${hosts[1]}:4100`;
await start(['bun', '--no-env-file', 'src/index.ts'], join(repo, 'apps/bff'), { DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '4100', BFF_ALLOWED_ORIGINS: Object.values(webs).map((p) => `http://${hosts[0]}:${p}`).join(',') }, 'http://localhost:4100/ready');
for (const [name, port] of Object.entries(webs)) await start(['node', 'server/index.mjs'], `/tmp/out-${name}`, { PORT: String(port), BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:4100' }, `http://localhost:${port}/login`);
const chrome = startChrome({ origins: [...Object.values(webs).map((p) => `http://${hosts[0]}:${p}`), api], hostsOnThisMachine: '*.tooday.test' });
const page = await chrome.openPage();
const RECORD = `
  window.marks = { frames: [] };
  (function look() {
    const text = document.body?.innerText.replace(/\\s+/g, ' ').trim() ?? '';
    const last = window.marks.frames.at(-1);
    if (!last || last[1] !== text) window.marks.frames.push([Math.round(performance.now()), text]);
    const button = [...document.querySelectorAll('button,input')].find((e) => Object.keys(e).some((k) => k.startsWith('__reactProps')) );
    if (button && !window.marks.live) window.marks.live = Math.round(performance.now());
    requestAnimationFrame(look);
  })();`;
await page.send('Page.addScriptToEvaluateOnNewDocument', { source: RECORD });
await page.send('Network.enable');
const account = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID() };
await page.open(`http://${hosts[0]}:4101/login`);
await page.evaluate(`fetch('${api}/trpc/auth.signup',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:'${JSON.stringify({ ...account, name: '하나' })}'}).then(r=>r.status)`);
const throttle = (on: boolean) => page.send('Network.emulateNetworkConditions', on ? { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 93_750 } : { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const screens = [
  { path: '/today', target: '오늘 · ' },
  { path: '/insights', target: '28일' },
  { path: '/tasks/new', target: '만들기' },
];
const got: Record<string, { shown: number[]; live: number[]; first: number[]; frames?: unknown; requests?: unknown }> = {};
await throttle(true);
for (const cache of ['처음', '다시']) {
  await page.send('Network.setCacheDisabled', { cacheDisabled: cache === '처음' });
  for (let i = 0; i < N; i++) for (const { path, target } of screens) for (const [name, port] of Object.entries(webs)) {
    await page.open(`http://${hosts[0]}:${port}${path}`);
    await waitFor(async () => { const { text, errors } = await page.read(); if (errors.length) throw new Error(errors.join()); if (!text.includes(target) || !(await page.evaluate('window.marks.live'))) throw new Error(`${path} ${text.slice(0, 200)}`); });
    await Bun.sleep(300);
    const m = (await page.evaluate('window.marks')) as { frames: [number, string][]; live: number };
    const requests = await page.evaluate(`performance.getEntriesByType('resource').filter(({name}) => name.includes('/assets/') && name.endsWith('.js')).length + '/' + performance.getEntriesByType('resource').filter(({name}) => name.includes('/trpc/')).map(({name}) => name.split('/trpc/')[1].split('?')[0]).join(',')`);
    const g = (got[`${cache} ${path} ${name}`] ??= { shown: [], live: [], first: [] });
    g.shown.push(m.frames.find(([, t]) => t.includes(target))![0]);
    g.first.push(m.frames.find(([, t]) => t !== '')![0]);
    g.live.push(m.live);
    g.requests = requests;
    g.frames = m.frames.map(([at, t]) => `${at}:${t.slice(0, 40)}`);
  }
}
for (const [k, g] of Object.entries(got)) console.log(`## ${k} | 무언가 보임 ${median(g.first)} | 화면 ${median(g.shown)} (${Math.min(...g.shown)}~${Math.max(...g.shown)}) | 입력 ${median(g.live)} | js ${g.requests} | ${JSON.stringify(g.frames)}`);
await page.send('Network.setCacheDisabled', { cacheDisabled: true });
for (let i = 0; i < 3; i++) for (const [name, port] of Object.entries(webs)) {
  await page.evaluate(`fetch('${api}/trpc/auth.logout',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:'{}'}).then(r=>r.status)`);
  await page.open(`http://${hosts[0]}:${port}/login`);
  await page.type('email', account.email); await page.type('password', account.password);
  await Bun.sleep(4000);
  const pressed = (await page.evaluate('performance.now()')) as number;
  await page.press('로그인');
  await waitFor(async () => { if (!(await page.read()).text.includes('오늘 · ')) throw new Error('아직'); });
  const m = (await page.evaluate('window.marks')) as { frames: [number, string][] };
  console.log(`## 로그인→오늘 ${name} ${m.frames.find(([, t]) => t.includes('오늘 · '))![0] - Math.round(pressed)}ms 오류 ${(await page.read()).errors.length}`);
}
await chrome.close();
for (const s of stops) s();
process.exit(0);
