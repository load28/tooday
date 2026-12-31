import { join } from 'node:path';
import { SQL } from 'bun';
import { type Page, startChrome, waitFor } from '../scripts/chrome.ts';
export { waitFor };
export const V = process.env.VARIANT ?? '?';
const repo = join(import.meta.dir, '..');
export const web = 'http://app.tooday.test:4100';
const api = 'http://api.tooday.test:4102';
export const sql = new SQL(process.env.PG_TEST_URL ?? '');
export const say = (text: string) => console.log(`M|${V}|${text}`);
type Line = { sse: boolean; mute: boolean };
const lines = new Set<Line>();
export const asked: string[] = [];
export const refused: string[] = [];
export const net = { dropChanges: false, muteSse: () => { for (const l of lines) if (l.sse) l.mute = true; } };
function proxy() {
  Bun.listen<any>({ hostname: '0.0.0.0', port: 4102, socket: {
    async open(s) {
      const line: Line = { sse: false, mute: false };
      s.data = { line, early: [] as Uint8Array[], up: null };
      lines.add(line);
      try {
        s.data.up = await Bun.connect({ hostname: '127.0.0.1', port: 4103, socket: {
          data(_u, d) { const h = Buffer.from(d).toString('latin1'); for (const m of h.matchAll(/HTTP\/1\.1 (4\d\d)/g)) refused.push(m[1] ?? ''); if (line.mute) return; if (line.sse && net.dropChanges && Buffer.from(d).includes('event: change')) return; s.write(Buffer.from(d)); },
          close() { if (!line.mute) s.end(); },
          error() { s.end(); },
        } });
        for (const d of s.data.early) s.data.up.write(d);
        s.data.early = [];
      } catch { s.end(); }
    },
    data(s, d) { const b = Buffer.from(d); for (const m of b.toString('latin1').matchAll(/(?:GET|POST) \S*?\/trpc\/([\w.,]+)/g)) asked.push(m[1] ?? ''); if (b.includes('GET /sync/events')) s.data.line.sse = true; if (s.data.up) s.data.up.write(b); else s.data.early.push(b); },
    close(s) { lines.delete(s.data.line); if (!s.data.line.mute) s.data.up?.end(); },
  } });
}
const stops: (() => Promise<unknown>)[] = [];
async function start(command: string[], cwd: string, env: Record<string, string>, readyUrl: string) {
  const s = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH ?? '', ...env }, stdout: 'ignore', stderr: 'inherit' });
  stops.push(() => { s.kill('SIGCONT'); s.kill(); return s.exited; });
  await waitFor(async () => { if (!(await fetch(readyUrl)).ok) throw new Error('x'); });
  return s;
}
export let bff: Bun.Subprocess;
export const startBff = async () => { bff = await start(['bun', '--no-env-file', 'src/index.ts'], join(repo, 'apps/bff'), { DATABASE_URL: process.env.PG_TEST_URL ?? '', REDIS_URL: process.env.REDIS_TEST_URL ?? '', BFF_PORT: '4103', BFF_ALLOWED_ORIGINS: web, BFF_RATE_LIMIT_SIGNUP_IP: '1000', BFF_RATE_LIMIT_LOGIN_IP: '1000' }, 'http://localhost:4103/ready'); };
export let page: Page & { send?: any };
export async function setup() {
  await startBff(); proxy();
  await start(['node', '.output/server/index.mjs'], join(repo, 'apps/web'), { PORT: '4100', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:4103' }, 'http://localhost:4100/login');
  const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
  stops.push(chrome.close);
  page = await chrome.openPage();
}
export const teardown = async () => { for (const s of stops.reverse()) await s(); };
const post = (p: string, input: object) => page.evaluate(`fetch('${api}/trpc/${p}',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:${JSON.stringify(JSON.stringify(input))}}).then((r)=>r.json())`);
export async function signup() {
  const account = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID() };
  await post('auth.signup', { ...account, name: '하나' });
  return account;
}
const send = (p: string, input: object, token?: string) => fetch(`http://localhost:4103/trpc/${p}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(input) }).then(async (r) => ({ status: r.status, body: (await r.json()) as any }));
export async function other(account: object) {
  const { body } = await send('auth.login', account);
  const token = body.result.data.accessToken as string;
  return async (p: string, input: object) => { const r = await send(p, input, token); if (r.status !== 200) throw new Error(p + JSON.stringify(r.body)); };
}
export async function world(count = 6) {
  await page.open(`${web}/login`);
  await waitFor(async () => { const { path, text } = await page.read(); if (!text.includes('가입하기') && path !== '/today') throw new Error('x'); });
  const account = await signup();
  const today = String(await page.evaluate(`new Intl.DateTimeFormat('sv-SE').format(new Date())`));
  const projectId = crypto.randomUUID();
  await post('task.createProject', { id: projectId, name: '프로젝트하나', color: 'blue' });
  const ids: string[] = [];
  for (let i = 0; i < count; i++) { const id = crypto.randomUUID(); ids.push(id); await post('task.create', { id, title: `업무${i}번`, date: today, startAt: '09:00', durationMin: 30, projectId }); }
  return { account, ids, projectId, today };
}
export async function openToday(text = '업무0번') {
  await page.open(`${web}/today`);
  await waitFor(async () => { if (!(await page.read()).text.includes(text)) throw new Error('x'); });
  await Bun.sleep(1500);
}
export const BTN = (text: string) => `[...document.querySelectorAll('button')].filter((b) => !b.disabled && b.innerText.includes('${text}')).at(-1)`;
/** 누르고, 제목 칸에 보인 값의 이력을 ms와 함께 준다 */
export const tap = (title: string, forMs: number, until = '업무', path = '/tasks/') => page.evaluate(`new Promise((done) => {
  const e = ${BTN(title)}; if (!e) return done({ error: '단추 없음 ' + document.body.innerText.slice(0, 200) });
  performance.clearResourceTimings(); const t0 = performance.now(); e.click(); const seen = []; let opened = null;
  const tick = () => { const ms = Math.round(performance.now() - t0); const on = location.pathname.startsWith('${path}');
    const v = on ? (document.querySelector('input')?.value ?? document.body.innerText.replace(/\\s+/g, ' ').slice(0, 60)) : null;
    if (v !== null && seen.at(-1)?.v !== v) seen.push({ ms, v }); if (opened === null && v?.includes('${until}')) opened = ms;
    if (ms > ${forMs}) done({ opened, seen, path: location.pathname, text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 160), calls: performance.getEntriesByType('resource').filter((r) => r.name.includes('/trpc/')).map((r) => r.name.split('/trpc/')[1].split('?')[0]) }); else requestAnimationFrame(tick); };
  requestAnimationFrame(tick); })`) as Promise<any>;
export const back = async (path = '/today') => { await page.back(); await waitFor(async () => { if ((await page.read()).path !== path) throw new Error('x'); }); await Bun.sleep(300); };
export const press = (text: string) => waitFor(() => page.evaluate(`(() => { const e = ${BTN(text)}; if (!e) throw new Error('none'); e.click(); })()`));
export const row = async (id: string) => { const [r] = await sql`select title, start_at, duration_min, status, project_id from tasks where id = ${id}`; return JSON.stringify(r ?? null); };
export const until = async (what: string, limit: number) => { const t0 = Date.now(); while (Date.now() - t0 < limit) { if ((await page.evaluate(`(document.querySelector('input')?.value ?? '') + ' ' + document.body.innerText`) as string).includes(what)) return `${((Date.now() - t0) / 1000).toFixed(1)}초`; await Bun.sleep(100); } return `${limit / 1000}초 넘게 아님`; };
