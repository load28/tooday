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
interface Seen { method: string; path: string; ask: string; status: number }
export const gate = { port: 4103, delay: 0, allowHeaders: null as string | null, allowMethods: null as string | null, seen: [] as Seen[] };
const proxy = (port: number, side: 'api' | 'ssr') => Bun.serve({ port, idleTimeout: 0, async fetch(req, server) {
  server.timeout(req, 0);
  const url = new URL(req.url);
  if (side === 'api' && gate.delay) await Bun.sleep(gate.delay);
  const target = side === 'api' ? gate.port : 4103;
  const res = await fetch(`http://localhost:${target}${url.pathname}${url.search}`, { method: req.method, headers: req.headers, body: ['GET', 'OPTIONS', 'HEAD'].includes(req.method) ? undefined : await req.arrayBuffer(), signal: req.signal, redirect: 'manual', decompress: false } as RequestInit);
  if (side === 'api') gate.seen.push({ method: req.method, path: url.pathname + url.search, ask: `${req.headers.get('access-control-request-method') ?? ''} ${req.headers.get('access-control-request-headers') ?? ''}`.trim(), status: res.status });
  if (req.method !== 'OPTIONS') return res;
  const headers = new Headers(res.headers);
  if (gate.allowHeaders) headers.set('access-control-allow-headers', gate.allowHeaders);
  if (gate.allowMethods) headers.set('access-control-allow-methods', gate.allowMethods);
  return new Response(null, { status: res.status, headers });
} });
async function start(command: string[], cwd: string, env: Record<string, string>, readyUrl: string) {
  const s = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH!, ...env }, stdout: 'ignore', stderr: 'ignore' });
  stops.push(() => { s.kill(); return s.exited; });
  await waitFor(async () => { const r = await fetch(readyUrl); if (!r.ok) throw new Error(String(r.status)); });
}
const bff = (port: number, origins: string) => start(['bun', '--no-env-file', 'src/index.ts'], join(repo, 'apps/bff'), { DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: String(port), BFF_ALLOWED_ORIGINS: origins, BFF_RATE_LIMIT_SIGNUP_IP: '1000' }, `http://localhost:${port}/ready`);
beforeAll(async () => {
  await bff(4103, web);
  await bff(4105, 'http://other.tooday.test:4100');
  const p = [proxy(4102, 'api'), proxy(4104, 'ssr')]; stops.push(async () => { for (const x of p) x.stop(true); });
  await start(['node', '.output/server/index.mjs'], join(repo, 'apps/web'), { PORT: '4100', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:4104' }, 'http://localhost:4100/robots.txt');
  const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
  stops.push(chrome.close);
  w.page = await chrome.openPage();
}, 90_000);
afterAll(async () => { for (const s of stops.reverse()) await s(); await sql.end(); }, 30_000);
export async function call(path: string, input: object, { method = 'POST', headers = {} }: { method?: string; headers?: Record<string, string> } = {}) {
  gate.seen.length = 0;
  const answer = await w.page.evaluate(`fetch('${api}/trpc/${path}',{method:'${method}',credentials:'include',headers:${JSON.stringify({ 'content-type': 'application/json', ...headers })},body:${JSON.stringify(JSON.stringify(input))}}).then((r)=>String(r.status),(e)=>e.message)`);
  await Bun.sleep(200);
  return `${answer} | ${gate.seen.filter(({ method }) => method !== 'GET').map((s) => `${s.method}${s.ask ? `(${s.ask})` : ''}→${s.status}`).join(', ') || '요청 없음'}`;
}
export const sees = (text: string, ms = 20_000) => waitFor(async () => { const s = await w.page.read(); if (!s.text.includes(text)) throw new Error(`x ${text}: ${s.path} ${s.text.slice(0, 200)}`); }, ms);
export async function world(n = 1) {
  await w.page.open(`${web}/login`);
  await sees('가입하기');
  const email = `${crypto.randomUUID()}@tooday.app`;
  await call('auth.signup', { email, password: crypto.randomUUID(), name: '하나' });
  const [{ id }] = await sql`select id from users where email = ${email}`;
  const today = await w.page.evaluate(`new Intl.DateTimeFormat('sv-SE').format(new Date())`);
  const ids: string[] = [];
  for (let i = 0; i < n; i += 1) { const t = crypto.randomUUID(); ids.push(t); await call('task.create', { id: t, title: `업무 ${i}`, date: today, startAt: `${String(9 + i).padStart(2, '0')}:00`, durationMin: 30, projectId: null }); }
  await w.page.open(`${web}/today`); await sees('업무 0'); await Bun.sleep(1200);
  return { id: id as string, ids };
}
export { waitFor };
