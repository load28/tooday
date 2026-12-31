import { afterAll, beforeAll, test } from 'bun:test';
import { join } from 'node:path';
import { $ } from 'bun';
import { startChrome, waitFor } from './chrome.ts';
const repo = join(import.meta.dir, '..');
const V = process.env.VARIANT ?? '?', MODE = process.env.MODE ?? 'drop', LIMIT = Number(process.env.LIMIT ?? 700), TABS = Number(process.env.TABS ?? 1);
const stops: (() => Promise<unknown>)[] = [];
let page: any, chrome: any, bff = 0;
const web = 'http://app.tooday.test:4100', api = 'http://api.tooday.test:4103', direct = 'http://localhost:4102';
async function start(command: string[], cwd: string, env: Record<string, string>, readyUrl: string) {
  const s = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH!, ...env }, stdout: 'ignore', stderr: 'inherit' });
  if (command.includes('src/index.ts')) bff = s.pid;
  stops.push(() => { s.kill(); return s.exited; });
  await waitFor(async () => { const r = await fetch(readyUrl); if (!r.ok) throw new Error(String(r.status)); });
}
// Chrome(4103) → 프록시 → BFF(4102). freeze: 그때 열린 SSE 연결만 바이트를 버린다(소켓은 산 채).
const links = new Set<any>();
const asked: string[] = [];
const TWO = MODE === 'drop2'; let upstream = 4102; const askedPorts: number[] = [];
function proxy() {
  Bun.listen({ hostname: '0.0.0.0', port: 4103, socket: {
    open(c: any) { c.data = { q: [], sse: false, frozen: false }; links.add(c); c.port = c.remotePort;
      c.data.to = upstream; Bun.connect({ hostname: '127.0.0.1', port: upstream, socket: {
        open(u: any) { c.data.up = u; for (const b of c.data.q) u.write(b); },
        data(_u: any, b: any) { if (!c.data.frozen) c.write(b); }, close() { if (!c.data.frozen) c.end(); }, error() {} } }); },
    data(c: any, b: any) { const line = /GET (\/sync\/events\S*)/.exec(b.toString()); if (line) { c.data.sse = true; askedPorts.push(c.data.to); asked.push(new URL(line[1]!, api).searchParams.get('connection') ?? '없음'); } const copy = Buffer.from(b); if (c.data.frozen) return; c.data.up ? c.data.up.write(copy) : c.data.q.push(copy); },
    close(c: any) { links.delete(c); if (!c.data.frozen && MODE !== 'stallhold') c.data.up?.end(); }, error() {} } });
}
beforeAll(async () => {
  proxy();
  await start(['bun', '--no-env-file', 'src/index.ts'], join(repo, 'apps/bff'), { DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '4102', BFF_ALLOWED_ORIGINS: web }, `${direct}/ready`);
  if (TWO) await start(['bun', '--no-env-file', 'src/index.ts'], join(repo, 'apps/bff'), { DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '4104', BFF_ALLOWED_ORIGINS: web }, 'http://localhost:4104/ready');
  await start(['node', '.output/server/index.mjs'], join(repo, 'apps/web'), { PORT: '4100', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: direct }, 'http://localhost:4100/login');
  chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
  stops.push(chrome.close);
  page = await chrome.openPage();
}, 90_000);
afterAll(async () => { for (const s of stops.reverse()) await s(); }, 30_000);
test('silent', async () => {
  await page.open(`${web}/login`);
  await waitFor(async () => { if (!(await page.read()).text.includes('가입하기')) throw new Error('x'); });
  const account = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID() };
  const signed = await page.evaluate(`fetch('${api}/trpc/auth.signup',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:${JSON.stringify(JSON.stringify({ ...account, name: '하나' }))}}).then((r)=>r.status)`);
  const call = (p: string, input: object, headers = {}) => fetch(`${direct}/trpc/${p}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native', ...headers }, body: JSON.stringify(input) }).then((r) => r.json() as any);
  const auth = { authorization: `Bearer ${(await call('auth.login', account)).result.data.accessToken}` };
  const add = (name: string) => call('task.createProject', { id: crypto.randomUUID(), name, color: 'blue' }, auth);
  const pages = [page]; while (pages.length < TABS) pages.push(await chrome.openPage());
  for (const p of pages) { await p.open(`${web}/projects`); await waitFor(async () => { if (!(await p.read()).text.includes('인사이트')) throw new Error('x'); }); }
  await Bun.sleep(3000);
  const sees = (name: string, limitMs: number) => Promise.all(pages.map(async (p) => { const t = performance.now(); try { await waitFor(async () => { if (!(await p.read()).text.includes(name)) throw new Error('x'); }, limitMs); return ((performance.now() - t) / 1000).toFixed(1) + 's'; } catch { return `>${limitMs / 1000}s`; } }));
  await add('평소');
  console.log(`SSE ${V} ${MODE} tabs=${TABS} signup=${signed} 평소 ${await sees('평소', 10_000)}`);
  if (MODE === 'steady') {
    const before = asked.length;
    for (let i = 0; i < 2; i += 1) await page.send('Runtime.evaluate', { expression: `window.open('${web}/projects')`, userGesture: true });
    await Bun.sleep(100_000);
    console.log(`SSE ${V} steady 처음 ${before}, 복제 둘 뒤 100초 ${asked.length}, 서로 다른 id ${new Set(asked).size}, 열린 SSE ${[...links].filter((c) => c.data.sse).length}`);
    return;
  }
  const sse = [...links].filter((c) => c.data.sse);
  if (MODE.startsWith('stall')) { process.kill(bff, 'SIGSTOP'); await Bun.sleep(150_000); process.kill(bff, 'SIGCONT'); }
  else for (const c of sse) c.data.frozen = true;
  if (TWO) upstream = 4104;
  await add('끊긴 뒤');
  console.log(`SSE ${V} ${MODE} tabs=${TABS} 연결 ${sse.length}개, 보이기까지 ${await sees('끊긴 뒤', LIMIT * 1000)}, 물은 SSE ${asked.length}, 서로 다른 id ${new Set(asked).size}, BFF별 ${JSON.stringify(Object.groupBy(askedPorts, String))}, 그 뒤 연 SSE ${[...links].filter((c) => c.data.sse).length - sse.length}`);
  if (TWO) {
    const id = crypto.randomUUID();
    const open = async (port: number) => { const res = await fetch(`http://localhost:${port}/sync/events?connection=${id}`, { headers: other }); const reader = res.body!.getReader(); const state = { text: '', closedAt: 0 }; void (async () => { for (;;) { const { done, value } = await reader.read(); if (done) break; state.text += new TextDecoder().decode(value); } state.closedAt = performance.now(); })(); return state; };
    const fresh = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID() };
    await call('auth.signup', { ...fresh, name: '둘' });
    const other = { authorization: `Bearer ${(await call('auth.login', fresh)).result.data.accessToken}` };
    const before = await open(4102); await Bun.sleep(300); const t = performance.now(); const after = await open(4104); await Bun.sleep(1500);
    console.log(`SSE ${V} 두 BFF 프로세스: 앞의 스트림 ${before.closedAt ? `${(before.closedAt - t).toFixed(0)}ms에 닫힘` : '안 닫힘'}, 뒤의 스트림 ${after.closedAt ? '닫힘' : '열림'} ${JSON.stringify(after.text.slice(0, 14))}`);
  }
}, 900_000);
