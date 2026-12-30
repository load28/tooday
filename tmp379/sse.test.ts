import { afterAll, beforeAll, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { $ } from 'bun';
import { startChrome, waitFor } from './chrome.ts';
const repo = join(import.meta.dir, '..');
const { LABEL = '?', MODE = 'freeze', PROTO = 'h1', IDLE = '0' } = process.env;
const LIMIT = Number(process.env.LIMIT ?? 400);
const s = PROTO === 'h2' ? 'https' : 'http';
const web = `${s}://app.tooday.test:4100`, api = `${s}://api.tooday.test:4103`, direct = 'http://localhost:4102';
const stops: (() => Promise<unknown>)[] = [];
let page: any, bff: any, chrome: any, front: any;
const say = (text: string) => console.log(`SSE ${LABEL} ${PROTO} ${MODE} ${text}`);
function start(command: string[], cwd: string, env: Record<string, string>) {
  const p = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH!, ...env }, stdout: 'ignore', stderr: 'inherit' });
  stops.push(() => { p.kill(9); return p.exited; });
  return p;
}
const ready = (url: string) => waitFor(async () => { const r = await fetch(url, { tls: { rejectUnauthorized: false } } as any); if (!r.ok) throw new Error(String(r.status)); });
const links = new Set<any>();
function wire() {
  Bun.listen({ hostname: '0.0.0.0', port: 4103, socket: {
    open(c: any) { c.data = { q: [], frozen: false }; links.add(c);
      Bun.connect({ hostname: '127.0.0.1', port: 4104, socket: {
        open(u: any) { c.data.up = u; for (const b of c.data.q) u.write(b); },
        data(_u: any, b: any) { if (!c.data.frozen) c.write(b); }, close() { if (!c.data.frozen) c.end(); }, error() {} } }); },
    data(c: any, b: any) { if (c.data.frozen) return; const copy = Buffer.from(b); c.data.up ? c.data.up.write(copy) : c.data.q.push(copy); },
    close(c: any) { links.delete(c); if (!c.data.frozen) c.data.up?.end(); }, error() {} } });
}
const events = () => (existsSync('/tmp/sse.log') ? readFileSync('/tmp/sse.log', 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []) as { t: number; e: string }[];
const since = (from: number) => events().filter(({ t }) => t >= from).map(({ t, e }) => `${e}@${((t - from) / 1000).toFixed(1)}`).join(' ') || '없음';
const openNow = () => events().reduce((n, { e }) => n + (e === 'open' ? 1 : e === 'close' ? -1 : 0), 0);
beforeAll(async () => {
  await $`rm -f /tmp/sse.log`;
  await $`openssl req -x509 -newkey rsa:2048 -nodes -days 2 -keyout /tmp/key.pem -out /tmp/cert.pem -subj /CN=tooday.test -addext ${'subjectAltName=DNS:*.tooday.test'}`.quiet();
  wire();
  bff = start(['bun', '--no-env-file', 'src/index.ts'], join(repo, 'apps/bff'), { DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '4102', BFF_ALLOWED_ORIGINS: web, ...(process.env.LIFE ? { BFF_SSE_MAX_LIFETIME_MS: process.env.LIFE } : {}) });
  await ready(`${direct}/ready`);
  start(['node', '.output/server/index.mjs'], join(repo, 'apps/web'), { PORT: '4101', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: direct });
  await ready('http://localhost:4101/login');
  await $`rm -f /tmp/ctl`;
  front = start(['node', 'tmp379/front.mjs', PROTO, '4104', '4102', IDLE], repo, {});
  start(['node', 'tmp379/front.mjs', PROTO, '4100', '4101', '0'], repo, {});
  await ready(`${s}://localhost:4100/login`);
  await ready(`${s}://localhost:4104/ready`);
  chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
  stops.push(chrome.close);
  page = await chrome.openPage();
}, 90_000);
afterAll(async () => { for (const stop of stops.reverse()) await stop(); }, 30_000);
test('sse', async () => {
  await page.open(`${web}/login`);
  await waitFor(async () => { if (!(await page.read()).text.includes('가입하기')) throw new Error('로그인 화면이 아님'); });
  const account = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID() };
  const signed = await page.evaluate(`fetch('${api}/trpc/auth.signup',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:${JSON.stringify(JSON.stringify({ ...account, name: '하나' }))}}).then((r)=>r.status)`);
  const call = (p: string, input: object, headers = {}) => fetch(`${direct}/trpc/${p}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native', ...headers }, body: JSON.stringify(input) }).then((r) => r.json() as any);
  const auth = { authorization: `Bearer ${(await call('auth.login', account)).result.data.accessToken}` };
  const add = (name: string) => call('task.createProject', { id: crypto.randomUUID(), name, color: 'blue' }, auth);
  await page.open(`${web}/projects`);
  await waitFor(async () => { if (!(await page.read()).text.includes('인사이트')) throw new Error('프로젝트 화면이 아님'); });
  await Bun.sleep(3000);
  const sees = async (name: string, limitMs: number) => { const t = performance.now(); try { await waitFor(async () => { if (!(await page.read()).text.includes(name)) throw new Error('x'); }, limitMs); return ((performance.now() - t) / 1000).toFixed(1) + '초'; } catch { return `>${limitMs / 1000}초`; } };
  await add('평소');
  say(`가입=${signed} SSE의 HTTP=${(events()[0] as any)?.v} 평소 ${await sees('평소', 10_000)} 열린 SSE ${openNow()}`);
  const from = Date.now();
  const TABS = Number(process.env.TABS ?? 1);
  const pages = [page];
  for (let i = 1; i < TABS; i++) { const p = await chrome.openPage(); await p.open(`${web}/projects`); await waitFor(async () => { if (!(await p.read()).text.includes('평소')) throw new Error('x'); }); pages.push(p); }
  if (TABS > 1) await Bun.sleep(6000);
  const all = async (name: string, limitMs: number) => (await Promise.all(pages.map(async (p) => { const t = performance.now(); try { await waitFor(async () => { if (!(await p.read()).text.includes(name)) throw new Error('x'); }, limitMs); return ((performance.now() - t) / 1000).toFixed(1) + '초'; } catch { return `>${limitMs / 1000}초`; } }))).join(' ');
  const from2 = Date.now();
  if (MODE === 'tabs') { say(`탭 ${TABS} 열린 SSE ${openNow()}`); for (const c of links) c.data.frozen = true; await add('끊긴 뒤'); say(`끊은 뒤 ${await all('끊긴 뒤', LIMIT * 1000)}`); }
  if (MODE === 'stopn') { say(`탭 ${TABS} 열린 SSE ${openNow()}`); await $`kill -STOP ${bff.pid}`; await Bun.sleep(Number(process.env.STOP ?? 80_000)); const woke = Date.now(); await $`kill -CONT ${bff.pid}`; await add('돌아온 뒤'); say(`돌아온 뒤 ${await all('돌아온 뒤', 60_000)}`); say(`돌아온 뒤 기록 ${since(woke)}`); }
  if (MODE === 'hang') { await Bun.write('/tmp/ctl', 'hang'); await $`kill -USR2 ${front.pid}`; await Bun.sleep(20_000); await Bun.write('/tmp/ctl', ''); await add('매달린 뒤'); say(`20초 매달리게 한 뒤 ${await sees('매달린 뒤', 90_000)}`); }
  if (MODE === 'refuse') { await Bun.write('/tmp/ctl', 'refuse'); await $`kill -USR2 ${front.pid}`; await Bun.sleep(75_000); await Bun.write('/tmp/ctl', ''); await add('거절 뒤'); say(`75초 거절한 뒤 ${await sees('거절 뒤', 60_000)}`); }
  if (TABS > 1) { say(`기록 ${since(from2)}`); return; }
  if (MODE === 'idle') { await Bun.sleep(200_000); await add('나중'); say(`200초 뒤 변경 ${await sees('나중', 10_000)}`); }
  if (MODE === 'freeze') { say(`끊은 TCP ${links.size}개`); for (const c of links) c.data.frozen = true; await add('끊긴 뒤'); say(`끊은 뒤 ${await sees('끊긴 뒤', LIMIT * 1000)}`); }
  if (MODE.startsWith('tab')) {
    await page.evaluate(`{ window.ticks = []; window.states = []; setInterval(() => ticks.push(Date.now()), 1000); for (const n of ['freeze', 'resume']) document.addEventListener(n, () => states.push(n + '@' + ((Date.now() - ${from}) / 1000).toFixed(1))); undefined }`);
    await page.send('Page.setWebLifecycleState', { state: 'frozen' });
    if (MODE === 'tabdead') { await Bun.sleep(10_000); for (const c of links) c.data.frozen = true; }
    await Bun.sleep(100_000); await add('얼린 사이'); await Bun.sleep(1000);
    const woke = Date.now(); await page.send('Page.setWebLifecycleState', { state: 'active' }); say(`깨운 뒤 ${await sees('얼린 사이', 100_000)}`); await Bun.sleep(5000);
    say(`깨운 뒤의 SSE ${since(woke)} | 상태 ${await page.evaluate('states.join(" ")')} | 얼린 동안 돈 1초 타이머 ${await page.evaluate(`ticks.filter((t) => t > ${from} + 2000 && t < ${woke}).length`)}`);
  }
  if (MODE === 'stop') {
    await $`kill -STOP ${bff.pid}`; await Bun.sleep(150_000); const woke = Date.now(); await $`kill -CONT ${bff.pid}`; await add('돌아온 뒤');
    say(`BFF가 돌아온 뒤 ${await sees('돌아온 뒤', 100_000)}`); await Bun.sleep(5000); say(`돌아온 뒤의 SSE ${since(woke)}`);
  }
  say(`SSE 기록 ${since(from)} | 끝에 열린 SSE ${openNow()}`);
}, 900_000);
