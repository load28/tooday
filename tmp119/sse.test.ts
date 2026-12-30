import { afterAll, beforeAll, test } from 'bun:test';
import { join } from 'node:path';
import { $ } from 'bun';
import { startChrome, waitFor } from './chrome.ts';
const repo = join(import.meta.dir, '..');
const V = process.env.VARIANT ?? '?', MODE = process.env.MODE ?? 'drop', LIMIT = Number(process.env.LIMIT ?? 700);
const stops: (() => Promise<unknown>)[] = [];
let page: any;
const web = 'http://app.tooday.test:4100', api = 'http://api.tooday.test:4103', direct = 'http://localhost:4102';
async function start(command: string[], cwd: string, env: Record<string, string>, readyUrl: string) {
  const s = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH!, ...env }, stdout: 'ignore', stderr: 'inherit' });
  stops.push(() => { s.kill(); return s.exited; });
  await waitFor(async () => { const r = await fetch(readyUrl); if (!r.ok) throw new Error(String(r.status)); });
}
// Chrome(4103) → 프록시 → BFF(4102). freeze: 그때 열린 SSE 연결만 바이트를 버린다(소켓은 산 채).
const links = new Set<any>();
function proxy() {
  Bun.listen({ hostname: '0.0.0.0', port: 4103, socket: {
    open(c: any) { c.data = { q: [], sse: false, frozen: false }; links.add(c); c.port = c.remotePort;
      Bun.connect({ hostname: '127.0.0.1', port: 4102, socket: {
        open(u: any) { c.data.up = u; for (const b of c.data.q) u.write(b); },
        data(_u: any, b: any) { if (!c.data.frozen) c.write(b); }, close() { if (!c.data.frozen) c.end(); }, error() {} } }); },
    data(c: any, b: any) { if (b.toString().includes('GET /sync/events')) c.data.sse = true; const copy = Buffer.from(b); if (c.data.frozen) return; c.data.up ? c.data.up.write(copy) : c.data.q.push(copy); },
    close(c: any) { links.delete(c); c.data.up?.end(); }, error() {} } });
}
beforeAll(async () => {
  proxy();
  await start(['bun', '--no-env-file', 'src/index.ts'], join(repo, 'apps/bff'), { DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '4102', BFF_ALLOWED_ORIGINS: web }, `${direct}/ready`);
  await start(['node', '.output/server/index.mjs'], join(repo, 'apps/web'), { PORT: '4100', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: direct }, 'http://localhost:4100/login');
  const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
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
  await page.open(`${web}/projects`);
  await waitFor(async () => { if (!(await page.read()).text.includes('인사이트')) throw new Error('x'); });
  await Bun.sleep(3000);
  const sees = async (name: string, limitMs: number) => { const t = performance.now(); try { await waitFor(async () => { if (!(await page.read()).text.includes(name)) throw new Error('x'); }, limitMs); return ((performance.now() - t) / 1000).toFixed(1) + 's'; } catch { return `>${limitMs / 1000}s`; } };
  await add('평소');
  console.log(`SSE ${V} ${MODE} signup=${signed} 평소 ${await sees('평소', 10_000)}`);
  const sse = [...links].filter((c) => c.data.sse);
  if (MODE === 'sleep') {
    const pids = (await $`pgrep chrome`.text()).trim().split('\n');
    await $`kill -STOP ${pids}`; await Bun.sleep(80_000); await add('잠든 사이'); await $`kill -CONT ${pids}`;
    console.log(`SSE ${V} sleep 깨어난 뒤 ${await sees('잠든 사이', 100_000)}`); await Bun.sleep(5000);
    console.log(`SSE ${V} sleep 열린 SSE ${[...links].filter((c) => c.data.sse).length}`); return;
  }
  if (MODE === 'freeze') for (const c of sse) c.data.frozen = true;
  else for (const c of sse) { await $`sudo iptables -I INPUT -i lo -p tcp --sport ${c.port} --dport 4103 -j DROP`; await $`sudo iptables -I INPUT -i lo -p tcp --sport 4103 --dport ${c.port} -j DROP`; }
  await add('끊긴 뒤');
  console.log(`SSE ${V} ${MODE} 연결 ${sse.length}개 끊은 뒤 ${await sees('끊긴 뒤', LIMIT * 1000)} 다시 연 SSE ${[...links].filter((c) => c.data.sse).length - sse.length}`);
}, 900_000);
