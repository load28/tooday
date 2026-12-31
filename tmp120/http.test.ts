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
  const chrome = startChrome({ origins: [api], hostsOnThisMachine: '*.tooday.test' });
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
  await Bun.sleep(80);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  await settle();
  const after = await metrics();
  const click = await page.evaluate('Math.max(0, ...ev)');
  return { click, ...diff(before, after) };
}
const diff = (a: any, b: any) => Object.fromEntries((['task', 'script', 'layout', 'style'] as const).map((k) => [k, Math.round((b[k] - a[k]) * 1000)]));
const button = (text: string) => `[...document.querySelectorAll('button')].find((b) => b.innerText.startsWith('${text}'))`;


test('http 주소', async () => {
  await page.open(`${web}/login`);
  await waitFor(async () => { if (!(await page.read()).text.includes('가입하기')) throw new Error('x'); });
  console.log(`HTTP ${V} 안전한 맥락`, await page.evaluate('isSecureContext + " " + typeof crypto.randomUUID + " " + typeof navigator.locks'));
  await post('auth.signup', { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' });
  const id = crypto.randomUUID();
  await post('task.createProject', { id, name: '첫 프로젝트', color: 'blue' });
  for (const path of ['/today', '/projects', '/projects/' + id, '/insights']) {
    await page.open(web + path); await Bun.sleep(3000);
    const { text, errors } = await page.read();
    console.log(`HTTP ${V} ${path}`, JSON.stringify(text.slice(0, 160)), JSON.stringify(errors).slice(0, 300));
  }
  await page.open(web + '/projects'); await Bun.sleep(2000);
  console.log(`HTTP ${V} 연 SSE`, await page.evaluate(`performance.getEntriesByType('resource').map((e) => e.name).filter((n) => n.includes('connection=')).map((n) => new URL(n).searchParams.get('connection')).join(' ')`));
  await post('task.createProject', { id: crypto.randomUUID(), name: '둘째 프로젝트', color: 'blue' }); await Bun.sleep(3000);
  console.log(`HTTP ${V} 다른 곳의 변경이 보임`, (await page.read()).text.includes('둘째 프로젝트'));
}, 60_000);
