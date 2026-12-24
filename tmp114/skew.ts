import { startChrome, waitFor } from './chrome.ts';
const N = 30, web = 'http://app.tooday.test:3000', api = 'http://api.tooday.test:3002';
const ok = (u: string) => waitFor(async () => { if (!(await fetch(u)).ok) throw new Error(u); });
Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: 'apps/bff', env: { PATH: process.env.PATH!, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3002', BFF_ALLOWED_ORIGINS: web, BFF_RATE_LIMIT_TRPC_ANON: '100000' }, stdout: 'ignore', stderr: 'inherit' });
await ok('http://localhost:3002/ready');
const pods = { a: 3101, b: 3102 } as const; type Pod = keyof typeof pods;
for (const [l, port] of Object.entries(pods)) Bun.spawn(['node', `/tmp/out-${l}/server/index.mjs`], { env: { PATH: process.env.PATH!, PORT: String(port), NODE_ENV: 'production', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3002' }, stdout: 'ignore', stderr: 'inherit' });
for (const port of Object.values(pods)) await ok(`http://localhost:${port}/robots.txt`);
type Mode = 'rr' | 'sticky' | 'shared' | 'leave';
let mode: Mode = 'rr', log: { path: string; pod: Pod; status: number }[] = [], gone: Pod | null = null;
const pick = (): Pod => (gone ? (gone === 'a' ? 'b' : 'a') : Math.random() < 0.5 ? 'a' : 'b');
const other = (p: Pod): Pod => (p === 'a' ? 'b' : 'a');
Bun.serve({ port: 3000, hostname: '0.0.0.0', async fetch(req) {
  const u = new URL(req.url); const stuck = /STICK=([ab])/.exec(req.headers.get('cookie') ?? '')?.[1] as Pod | undefined;
  let pod = (mode === 'sticky' || mode === 'leave') && stuck && stuck !== gone ? stuck : pick();
  const ask = (p: Pod) => fetch(`http://localhost:${pods[p]}${u.pathname}${u.search}`, { headers: req.headers, redirect: 'manual' });
  let res = await ask(pod);
  if (mode === 'shared' && u.pathname.startsWith('/assets/') && res.status === 404) { pod = other(pod); res = await ask(pod); }
  log.push({ path: u.pathname, pod, status: res.status });
  if (mode === 'leave' && u.pathname === '/login' && !gone) gone = pod;
  const headers = new Headers(res.headers); headers.delete('content-encoding'); headers.delete('content-length');
  if (mode === 'sticky' || mode === 'leave') headers.append('set-cookie', `STICK=${pod}; Max-Age=60; Path=/`);
  return new Response(res.body, { status: res.status, headers });
} });
const files = async (p: Pod) => new Set((await (await fetch(`http://localhost:${pods[p]}/login`)).text()).match(/\/assets\/[\w.-]+\.(?:js|css)/g));
const [fa, fb] = [await files('a'), await files('b')];
console.log(`## /login의 파일 a ${fa.size} b ${fb.size} 이름이 같은 것 ${[...fa].filter((f) => fb.has(f)).length}`);
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const page = (await chrome.openPage()) as any; await page.send('Network.enable');
const TAKES = `(()=>{const i=document.querySelector('input[name="email"]');return !!i&&Object.keys(i).some(k=>k.startsWith('__reactProps'))})()`;
for (const m of ['rr', 'sticky', 'shared', 'leave'] as Mode[]) {
  mode = m; let works = 0, shown = 0, missing = 0, docs = 0;
  for (let i = 0; i < N; i++) {
    gone = null; await page.open('about:blank'); await page.send('Network.clearBrowserCookies'); await page.send('Network.clearBrowserCache');
    log = []; await page.open(`${web}/login`);
    let took = false; for (const end = Date.now() + 1500; !took && Date.now() < end; ) { took = await page.evaluate(TAKES); if (!took) await Bun.sleep(30); }
    if (took) works++; if ((await page.read()).text.includes('가입하기')) shown++;
    missing += log.filter((r) => r.status === 404).length; docs += log.filter((r) => r.path === '/login').length;
  }
  console.log(`## ${m}: 화면이 보임 ${shown}/${N}, 입력을 받음 ${works}/${N}, 404 ${missing}, 문서 요청 ${docs}`);
}
await chrome.close(); process.exit(0);
