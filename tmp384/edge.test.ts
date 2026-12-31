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
  await Bun.sleep(80);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  await settle();
  const after = await metrics();
  const click = await page.evaluate('Math.max(0, ...ev)');
  return { click, ...diff(before, after) };
}
const diff = (a: any, b: any) => Object.fromEntries((['task', 'script', 'layout', 'style'] as const).map((k) => [k, Math.round((b[k] - a[k]) * 1000)]));
const button = (text: string) => `[...document.querySelectorAll('button')].find((b) => b.innerText.startsWith('${text}'))`;


test('가장자리', async () => {
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.open(`${web}/login`);
  await waitFor(async () => { if (!(await page.read()).text.includes('가입하기')) throw new Error('x'); });
  const email = `${crypto.randomUUID()}@tooday.app`;
  await post('auth.signup', { email, password: crypto.randomUUID(), name: '하나' });
  const projectId = crypto.randomUUID();
  await post('task.createProject', { id: projectId, name: '큰 프로젝트', color: 'blue' });
  const [{ id: userId }] = await sql`select id from users where email = ${email}`;
  await sql`insert into tasks (id, user_id, project_id, title, date, start_at, duration_min, status, position, sync_seq) select gen_random_uuid(), ${userId}, ${projectId}, '업무 ' || i || case i % 5 when 0 then repeat(' 긴 제목', 45) when 1 then ' 👩‍👩‍👧‍👦🎉' when 2 then ' สวัสดีครับ ที่นี่' when 3 then ' مرحبا بالعالم' else '' end, to_char(date '2025-01-01' + i, 'YYYY-MM-DD'), '09:00', 30, case when i > 1000 then 'done' else 'todo' end, 'a' || lpad(i::text, 6, '0'), 1 from generate_series(1, 1100) i`;
  await page.open(`${web}/projects/${projectId}`);
  await waitFor(async () => { if (!(await page.evaluate('document.body.textContent')).includes('업무 1000')) throw new Error('x'); });
  await settle();
  const list = `[...document.querySelectorAll('main button')].filter((b) => b.textContent.startsWith('업무 '))`;
  const S = `document.querySelector('main')`;
  const say = async (k: string, e: string) => console.log(`PROP ${V} ${k}`, JSON.stringify(await page.evaluate(e)));
  const shot = async () => { await settle(); await Bun.sleep(400); const { data } = await page.send('Page.captureScreenshot', { format: 'png' }); return Bun.hash(data).toString(16); };
  const top = `(() => { const b = ${list}.find((b) => b.getBoundingClientRect().top > 200); return b.textContent.slice(0, 7) + ' @' + Math.round(b.getBoundingClientRect().top); })()`;
  const heights = `[[...new Set(${list}.map((b) => b.offsetHeight))], ${S}.scrollHeight]`;
  await say('처음 줄 높이들과 전체 높이', heights);
  await say('그린 줄 수, 단추의 content-visibility', `[${list}.filter((b) => b.firstElementChild.checkVisibility({ contentVisibilityAuto: true })).length, getComputedStyle(${list}[0]).contentVisibility, getComputedStyle(${list}[0]).containIntrinsicBlockSize]`);
  const through = async () => { for (let y = 0; y < 60000; y += 700) { await page.evaluate(`new Promise((r) => { ${S}.scrollTop = ${y}; requestAnimationFrame(() => requestAnimationFrame(r)); })`); } await settle(); };
  await through(); await say('끝까지 훑은 뒤', heights); await page.evaluate(`${S}.scrollTo(0, 0)`);
  await page.evaluate(`${S}.scrollTo(0, 1e6)`); await settle(); const end = await page.evaluate(top);
  await page.evaluate(`${list}.find((b) => b.getBoundingClientRect().top > 200).click()`);
  await waitFor(async () => { if (!(await page.evaluate('location.pathname')).startsWith('/tasks/')) throw new Error('x'); }); await settle();
  await page.back(); await waitFor(async () => { if (!(await page.evaluate('location.pathname')).startsWith('/projects/')) throw new Error('x'); }); await settle();
  console.log(`PROP ${V} 맨 아래에서`, end, '→ 뒤로', await page.evaluate(top)); await page.evaluate(`${S}.scrollTo(0, 0)`);
  const rest = await shot();
  await page.evaluate(`${list}[2].focus()`);
  const key = (type: string, k: string, vk: number, modifiers = 0) => page.send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: vk, modifiers });
  await key('keyDown', 'Tab', 9); await key('keyUp', 'Tab', 9);
  await say('Tab 뒤 포커스', `[document.activeElement.textContent.slice(0, 5), document.activeElement.matches(':focus-visible'), getComputedStyle(document.activeElement).boxShadow]`);
  const focus = await shot();
  for (let n = 0; n < 40; n++) { await key('keyDown', 'Tab', 9); await key('keyUp', 'Tab', 9); }
  await settle(); await say('Tab 40번 더', `[document.activeElement.textContent.slice(0, 6), Math.round(document.activeElement.getBoundingClientRect().top)]`);
  const far = await shot();
  await page.evaluate(`document.activeElement.blur(); ${S}.scrollTo(0, 0)`); await settle();
  const box = await page.evaluate(`(() => { const r = ${list}[3].getBoundingClientRect(); return { x: r.x + 60, y: r.y + 20 }; })()`);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...box, button: 'left', clickCount: 1 });
  await Bun.sleep(700); const pressed = await shot(); await say('누른 줄의 딤', `getComputedStyle(${list}[3]).getPropertyValue('--press-dim')`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 1, y: 1, button: 'left', clickCount: 1 });
  console.log(`PROP ${V} 그림: 그대로 ${rest} 포커스 ${focus} 먼 포커스 ${far} 누름 ${pressed}`);
  { const { data } = await page.send('Page.printToPDF', {}) as any; const raw = Buffer.from(data, 'base64').toString('latin1'); console.log(`PROP ${V} 인쇄 ${raw.length}바이트, 쪽 ${(raw.match(/\/Type\s*\/Page\b/g) ?? []).length}`); }
  await page.send('Page.setFontSizes', { fontSizes: { standard: 24, fixed: 20 } }); await settle(); await say('뿌리 글자', `getComputedStyle(document.documentElement).fontSize`);
  await page.evaluate(`document.querySelectorAll('main [data-part=item]')[2].click()`); await settle();
  await page.evaluate(`document.querySelectorAll('main [data-part=item]')[0].click()`); await waitFor(async () => { if ((await page.evaluate(`${list}.length`)) !== 1000) throw new Error('탭'); }); await settle();
  await say('큰 글자 처음', heights);
  await page.evaluate(`${S}.scrollTo(0, 30000)`); await settle();
  await say('큰 글자 30000', `[${S}.scrollTop, ${top}]`);
  await page.evaluate(`${list}.find((b) => b.getBoundingClientRect().top > 200).click()`);
  await waitFor(async () => { if (!(await page.evaluate('location.pathname')).startsWith('/tasks/')) throw new Error('x'); }); await settle();
  await page.back(); await waitFor(async () => { if (!(await page.evaluate('location.pathname')).startsWith('/projects/')) throw new Error('x'); }); await settle();
  await say('큰 글자 뒤로(30000에서 바로)', `[${S}.scrollTop, ${top}]`);
  const wheel = async (dy: number, times: number) => { const jumps: number[] = []; for (let n = 0; n < times; n++) { jumps.push(await page.evaluate(`new Promise((r) => { const b = ${list}.find((b) => b.getBoundingClientRect().top > 300); const t = b.getBoundingClientRect().top; ${S}.scrollBy(0, ${dy}); requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => r(Math.round(b.getBoundingClientRect().top - t + ${dy}))))); })`)); } return jumps; };
  console.log(`PROP ${V} 큰 글자 위로 굴릴 때 튐`, JSON.stringify(await wheel(-150, 25)));
  await page.evaluate(`${S}.scrollTo(0, 0)`); await settle(); console.log(`PROP ${V} 큰 글자 아래로 굴릴 때 튐`, JSON.stringify(await wheel(150, 25)));
  await through(); await say('큰 글자 훑은 뒤', heights);
  await page.evaluate(`${S}.scrollTo(0, 3000)`); await settle(); const mid = await page.evaluate(top);
  await page.evaluate(`${list}.find((b) => b.getBoundingClientRect().top > 200).click()`);
  await waitFor(async () => { if (!(await page.evaluate('location.pathname')).startsWith('/tasks/')) throw new Error('x'); }); await settle();
  await page.back(); await waitFor(async () => { if (!(await page.evaluate('location.pathname')).startsWith('/projects/')) throw new Error('x'); }); await settle();
  console.log(`PROP ${V} 큰 글자 훑고 3000에서`, mid, '→ 뒤로', await page.evaluate(top));
}, 150_000);
