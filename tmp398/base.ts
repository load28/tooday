import { afterAll, beforeAll } from 'bun:test';
import { join } from 'node:path';
import { SQL } from 'bun';
import { startChrome, waitFor } from './chrome.ts';
const repo = join(import.meta.dir, '..');
export const V = process.env.VARIANT ?? '?';
const stops: (() => Promise<unknown>)[] = [];
export const w: { page: any } = { page: null };
export const web = 'http://app.tooday.test:4100', api = 'http://api.tooday.test:4102';
export const sql = new SQL(process.env.PG_TEST_URL!);
export type Mode = 'pass' | 'hang' | 'down';
export const gate = { ssr: 'pass' as Mode, api: 'pass' as Mode, delay: 0, seen: [] as { side: string; method: string; path: string; at: number }[] };
const proxy = (side: 'ssr' | 'api', port: number) => Bun.serve({ port, idleTimeout: 0, async fetch(req, server) {
  server.timeout(req, 0);
  const url = new URL(req.url);
  gate.seen.push({ side, method: req.method, path: url.pathname, at: performance.now() });
  if (side === 'api' && gate.delay) await Bun.sleep(gate.delay);
  if (gate[side] === 'hang') { await new Promise(() => {}); }
  if (gate[side] === 'down') { return new Response('x', { status: 503 }); }
  return fetch(`http://localhost:4103${url.pathname}${url.search}`, { method: req.method, headers: req.headers, body: req.method === 'GET' || req.method === 'OPTIONS' ? undefined : await req.arrayBuffer(), signal: req.signal, redirect: 'manual', decompress: false } as RequestInit);
} });
async function start(command: string[], cwd: string, env: Record<string, string>, readyUrl: string) {
  const s = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH!, ...env }, stdout: 'ignore', stderr: 'ignore' });
  stops.push(() => { s.kill(); return s.exited; });
  await waitFor(async () => { const r = await fetch(readyUrl); if (!r.ok) throw new Error(String(r.status)); });
}
beforeAll(async () => {
  await start(['bun', '--no-env-file', 'src/index.ts'], join(repo, 'apps/bff'), { DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '4103', BFF_ALLOWED_ORIGINS: web, BFF_RATE_LIMIT_SIGNUP_IP: '1000', ...JSON.parse(process.env.BFF_ENV ?? '{}') }, 'http://localhost:4103/ready');
  const p = [proxy('api', 4102), proxy('ssr', 4104)]; stops.push(async () => { for (const x of p) x.stop(true); });
  await start(['node', '.output/server/index.mjs'], join(repo, 'apps/web'), { PORT: '4100', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:4104' }, 'http://localhost:4100/robots.txt');
  const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
  stops.push(chrome.close);
  w.page = await chrome.openPage();
  await w.page.evaluate('1');
}, 90_000);
afterAll(async () => { for (const s of stops.reverse()) await s(); await sql.end(); }, 30_000);
export const post = (p: string, input: object) => w.page.evaluate(`fetch('${api}/trpc/${p}',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:${JSON.stringify(JSON.stringify(input))}}).then((r)=>r.json())`);
export async function signup() {
  await w.page.open(`${web}/login`);
  await waitFor(async () => { if (!(await w.page.read()).text.includes('가입하기')) throw new Error('x'); });
  const email = `${crypto.randomUUID()}@tooday.app`, password = crypto.randomUUID();
  await post('auth.signup', { email, password, name: '하나' });
  const [{ id }] = await sql`select id from users where email = ${email}`;
  return { id, email, password };
}
export const sees = (text: string, ms = 20_000) => waitFor(async () => { const s = await w.page.read(); if (!s.text.includes(text)) throw new Error(`x ${text}: ${s.path} ${s.text.slice(0, 200)}`); }, ms);
export const press = (label: string) => waitFor(() => w.page.evaluate(`(() => { const e = [...document.querySelectorAll('button')].filter((b) => b.innerText.includes('${label}')).at(-1); if (!e || e.disabled || !Object.keys(e).some((k) => k.startsWith('__reactProps'))) throw new Error('none ${label}'); e.click(); })()`));
export async function world(n = 1) {
  const { id } = await signup();
  const today = await w.page.evaluate(`new Intl.DateTimeFormat('sv-SE').format(new Date())`);
  const ids: string[] = [];
  for (let i = 0; i < n; i += 1) { const t = crypto.randomUUID(); ids.push(t); await post('task.create', { id: t, title: `업무 ${i}`, date: today, startAt: `${String(9 + i).padStart(2, '0')}:00`, durationMin: 30, projectId: null }); }
  await w.page.open(`${web}/today`); await sees('업무 0'); await Bun.sleep(1200);
  return { id, ids };
}
export { waitFor };
