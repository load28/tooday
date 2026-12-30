import { afterAll, beforeAll, test } from 'bun:test';
import { join } from 'node:path';
import { SQL } from 'bun';
import { startChrome, waitFor } from './chrome.ts';
const repo = join(import.meta.dir, '..');
const V = process.env.VARIANT ?? '?';
const SIZES = (process.env.SIZES ?? '100,1000,3000').split(',').map(Number);
const stops: (() => Promise<unknown>)[] = [];
let page: any;
const web = 'http://app.tooday.test:4100', api = 'http://api.tooday.test:4102';
const sql = new SQL(process.env.PG_TEST_URL!);
async function start(command: string[], cwd: string, env: Record<string, string>, readyUrl: string) {
  const s = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH!, ...env }, stdout: 'ignore', stderr: 'inherit' });
  stops.push(() => { s.kill(); return s.exited; });
  await waitFor(async () => { const r = await fetch(readyUrl); if (!r.ok) throw new Error(String(r.status)); });
}
beforeAll(async () => {
  await start(['bun', '--no-env-file', 'src/index.ts'], join(repo, 'apps/bff'), { DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '4102', BFF_ALLOWED_ORIGINS: web, BFF_RATE_LIMIT_SIGNUP_IP: '1000' }, 'http://localhost:4102/ready');
  await start(['node', '.output/server/index.mjs'], join(repo, 'apps/web'), { PORT: '4100', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:4102' }, 'http://localhost:4100/login');
  const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
  stops.push(chrome.close);
  page = await chrome.openPage();
  await page.send('Performance.enable');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
}, 90_000);
afterAll(async () => { for (const s of stops.reverse()) await s(); await sql.end(); }, 30_000);
const post = (p: string, input: object) => page.evaluate(`fetch('${api}/trpc/${p}',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:${JSON.stringify(JSON.stringify(input))}}).then((r)=>r.json())`);
async function metrics() {
  const { metrics } = await page.send('Performance.getMetrics');
  const m = Object.fromEntries(metrics.map((x: any) => [x.name, x.value]));
  return { task: m.TaskDuration, script: m.ScriptDuration, layout: m.LayoutDuration, style: m.RecalcStyleDuration, nodes: m.Nodes, heap: m.JSHeapUsedSize };
}
const settle = () => page.evaluate(`new Promise((r) => { const t0 = performance.now(); let prev = t0, busy = t0; const tick = () => { const n = performance.now(); if (n - prev > 40) busy = n; prev = n; if (n - t0 > 400 && n - busy > 250 || n - t0 > 15000) r(); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); })`);
async function tap(find: string) {
  const box = await waitFor(async () => { const b = await page.evaluate(`(() => { const e = ${find}; if (!e) throw new Error('no element'); e.scrollIntoView({block:'nearest'}); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`); return b; });
  await page.evaluate(`window.ev = []; window.po?.disconnect(); window.po = new PerformanceObserver((l) => ev.push(...l.getEntries().filter((e) => e.name === 'click').map((e) => e.duration))); po.observe({ type: 'event', durationThreshold: 16 });`);
  const before = await metrics();
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  await settle();
  const after = await metrics();
  const click = await page.evaluate('Math.max(0, ...ev)');
  return { click, ...diff(before, after) };
}
const diff = (a: any, b: any) => Object.fromEntries((['task', 'script', 'layout', 'style'] as const).map((k) => [k, Math.round((b[k] - a[k]) * 1000)]));
const button = (text: string) => `[...document.querySelectorAll('button')].find((b) => b.innerText.startsWith('${text}'))`;
test.each(SIZES)('n=%d', async (n) => {
  await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await page.open(`${web}/login`);
  await waitFor(async () => { if (!(await page.read()).text.includes('가입하기')) throw new Error('x'); });
  const email = `${crypto.randomUUID()}@tooday.app`;
  await post('auth.signup', { email, password: crypto.randomUUID(), name: '하나' });
  const projectId = crypto.randomUUID();
  await post('task.createProject', { id: projectId, name: '큰 프로젝트', color: 'blue' });
  const [{ id: userId }] = await sql`select id from users where email = ${email}`;
  await sql`insert into tasks (id, user_id, project_id, title, date, start_at, duration_min, status, position, sync_seq)
    select gen_random_uuid(), ${userId}, ${projectId}, '업무 제목 ' || i, to_char(date '2025-01-01' + (i % 700), 'YYYY-MM-DD'), '09:00', 30, case when i <= 20 then 'todo' else 'done' end, 'a' || lpad(i::text, 6, '0'), 1 from generate_series(1, ${n + 20}::int) i`;
  await page.send('Profiler.enable'); await page.send('Profiler.setSamplingInterval', { interval: 200 });
  await page.open(`${web}/projects`);
  await waitFor(async () => { if (!(await page.read()).text.includes('큰 프로젝트')) throw new Error('x'); });
  await settle();
  await tap(button('큰 프로젝트'));
  for (const label of ['완료', '할 일']) {
    await page.send('Profiler.start');
    await tap(button(label));
    const { profile } = await page.send('Profiler.stop');
    const nodes = new Map(profile.nodes.map((x: any) => [x.id, x])); const parent = new Map(); for (const x of profile.nodes) for (const c of x.children ?? []) parent.set(c, x.id);
    const self: any = {}, total: any = {};
    const nm = (x: any) => `${x.callFrame.functionName || '(anon)'} ${x.callFrame.url.split('/').pop()}:${x.callFrame.lineNumber + 1}`;
    profile.samples.forEach((id: number, i: number) => { const d = profile.timeDeltas[i] / 1000; let x: any = nodes.get(id); self[nm(x)] = (self[nm(x)] ?? 0) + d; const seen = new Set(); while (x) { const k = nm(x); if (!seen.has(k)) { seen.add(k); total[k] = (total[k] ?? 0) + d; } x = nodes.get(parent.get(x.id)); } });
    for (const [t, o] of [['self', self], ['total', total]] as const) for (const [k, v] of Object.entries(o).sort((a: any, b: any) => b[1] - a[1]).slice(0, t === 'self' ? 18 : 45)) console.log(`BENCH prof ${label} ${t} ${(v as number).toFixed(0)}ms ${k}`);
  }
}, 200_000);
