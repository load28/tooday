import { join } from 'node:path';
import { SQL } from 'bun';
import { startChrome, waitFor } from './chrome.ts';
export { waitFor };
const repo = join(import.meta.dir, '..');
export const api = 'http://api.tooday.test:4102';
export const VARIANTS = (process.env.VARIANTS ?? 'main,T384').split(',');
export const web = Object.fromEntries(VARIANTS.map((v, i) => [v, `http://app.tooday.test:${4110 + i}`])) as Record<string, string>;
export const sql = new SQL(process.env.PG_TEST_URL!);
const stops: (() => Promise<unknown>)[] = [];
async function start(command: string[], cwd: string, env: Record<string, string>, readyUrl: string) {
  const s = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH!, ...env }, stdout: 'ignore', stderr: 'inherit' });
  stops.push(() => { s.kill(); return s.exited; });
  await waitFor(async () => { const r = await fetch(readyUrl); if (!r.ok) throw new Error(String(r.status)); });
}
export let page: any;
export async function boot() {
  await start(['bun', '--no-env-file', 'src/index.ts'], join(repo, 'apps/bff'), { DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '4102', BFF_ALLOWED_ORIGINS: Object.values(web).join(','), BFF_RATE_LIMIT_SIGNUP_IP: '1000' }, 'http://localhost:4102/ready');
  for (const [i, v] of VARIANTS.entries()) await start(['node', `/tmp/out/${v}/server/index.mjs`], join(repo, 'apps/web'), { PORT: String(4110 + i), BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:4102' }, `http://localhost:${4110 + i}/login`);
  const chrome = startChrome({ origins: [...Object.values(web), api], hostsOnThisMachine: '*.tooday.test' });
  stops.push(chrome.close);
  page = await chrome.openPage();
  await page.send('Performance.enable');
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
}
export async function halt() { for (const s of stops.reverse()) await s(); await sql.end(); process.exit(0); }
export const post = (p: string, input: object) => page.evaluate(`fetch('${api}/trpc/${p}',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:${JSON.stringify(JSON.stringify(input))}}).then((r)=>r.json())`);
export async function person() {
  await page.open(`${web[VARIANTS[0]!]}/login`);
  await waitFor(async () => { if (!(await page.read()).text.includes('가입하기')) throw new Error('x'); });
  const email = `${crypto.randomUUID()}@tooday.app`;
  await post('auth.signup', { email, password: crypto.randomUUID(), name: '하나' });
  const projectId = crypto.randomUUID();
  await post('task.createProject', { id: projectId, name: '큰 프로젝트', color: 'blue' });
  const [{ id: userId }] = await sql`select id from users where email = ${email}`;
  return { projectId, userId };
}
export async function metrics() {
  const { metrics } = await page.send('Performance.getMetrics');
  const m = Object.fromEntries(metrics.map((x: any) => [x.name, x.value]));
  return { task: m.TaskDuration, script: m.ScriptDuration, layout: m.LayoutDuration, style: m.RecalcStyleDuration };
}
export const diff = (a: any, b: any) => Object.fromEntries((['task', 'script', 'layout', 'style'] as const).map((k) => [k, Math.round((b[k] - a[k]) * 1000)]));
export const settle = () => page.evaluate(`new Promise((r) => { const t0 = performance.now(); let prev = t0, busy = t0; const tick = () => { const n = performance.now(); if (n - prev > 40) busy = n; prev = n; if (n - t0 > 400 && n - busy > 250 || n - t0 > 15000) r(); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); })`);
export async function tapTab(index: number) {
  const box = await page.evaluate(`(() => { const r = document.querySelectorAll('main [data-part=item]')[${index}].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await page.evaluate(`window.ev = []; window.po?.disconnect(); window.po = new PerformanceObserver((l) => ev.push(...l.getEntries().filter((e) => e.name === 'click').map((e) => e.duration))); po.observe({ type: 'event', durationThreshold: 16 });`);
  const before = await metrics();
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...box, button: 'left', clickCount: 1 });
  await Bun.sleep(60);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...box, button: 'left', clickCount: 1 });
  await settle();
  return { click: await page.evaluate('Math.max(0, ...ev)'), ...diff(before, await metrics()) };
}
export const list = `[...document.querySelectorAll('main button')].filter((b) => b.textContent.startsWith('업무'))`;
export const M = `document.querySelector('main')`;
export async function openProject(v: string, projectId: string, count: number) {
  await page.open(`${web[v]}/projects/${projectId}`);
  await waitFor(async () => { const n = await page.evaluate(`${list}.length`); if (n !== count) throw new Error(`줄 ${n}`); }, 60_000);
  await settle();
}
