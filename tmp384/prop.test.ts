import { afterAll, beforeAll, test } from 'bun:test';
import { join } from 'node:path';
import { SQL } from 'bun';
import { startChrome, waitFor } from '../scripts/chrome.ts';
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

test('성질', async () => {
  await page.open(`${web}/login`);
  await waitFor(async () => { if (!(await page.read()).text.includes('가입하기')) throw new Error('x'); });
  const email = `${crypto.randomUUID()}@tooday.app`;
  await post('auth.signup', { email, password: crypto.randomUUID(), name: '하나' });
  const projectId = crypto.randomUUID();
  await post('task.createProject', { id: projectId, name: '큰 프로젝트', color: 'blue' });
  const [{ id: userId }] = await sql`select id from users where email = ${email}`;
  await sql`insert into tasks (id, user_id, project_id, title, date, start_at, duration_min, status, position, sync_seq) select gen_random_uuid(), ${userId}, ${projectId}, '업무 제목 ' || i, to_char(date '2025-01-01' + i, 'YYYY-MM-DD'), '09:00', 30, 'todo', 'a' || lpad(i::text, 6, '0'), 1 from generate_series(1, 1000) i`;
  await page.open(`${web}/projects/${projectId}`);
  await waitFor(async () => { if (!(await page.evaluate('document.body.textContent')).includes('업무 제목 1000')) throw new Error('x'); });
  await settle();
  const list = `[...document.querySelectorAll('button')].filter((b) => b.textContent.includes('업무 제목'))`;
  const scroller = `(() => { let e = ${list}[0]; while (e && !(e.scrollHeight > e.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement; return e ?? document.scrollingElement; })()`;
  console.log(`PROP ${V} 줄 높이(보이는, 안 보이는)`, await page.evaluate(`JSON.stringify([${list}[0].getBoundingClientRect().height, ${list}[900].getBoundingClientRect().height])`), '전체 높이', await page.evaluate(`${scroller}.scrollHeight + ' ' + ${scroller}.tagName`));
  await page.evaluate(`${scroller}.scrollTo(0, 30000)`); await settle();
  const at = await page.evaluate(`${scroller}.scrollTop + ' ' + ${list}.find((b) => b.getBoundingClientRect().top > 200)?.innerText.split('\\n')[0]`);
  await page.evaluate(`${list}.find((b) => b.getBoundingClientRect().top > 200).click()`);
  await waitFor(async () => { if (!(await page.evaluate('location.pathname')).startsWith('/tasks/')) throw new Error('x'); }); await settle();
  await page.back(); await waitFor(async () => { if (!(await page.evaluate('location.pathname')).startsWith('/projects/')) throw new Error('x'); }); await settle();
  console.log(`PROP ${V} 스크롤`, at, '→ 뒤로 간 뒤', await page.evaluate(`${scroller}.scrollTop + ' ' + ${list}.find((b) => b.getBoundingClientRect().top > 200)?.innerText.split('\\n')[0]`));
  await page.evaluate(`${scroller}.scrollTo(0, 0)`); await settle();
  console.log(`PROP ${V} 찾기 window.find`, await page.evaluate(`window.find('업무 제목 777')`), await page.evaluate(`getSelection().toString() + ' top=' + Math.round(getSelection().getRangeAt(0).getBoundingClientRect().top)`));
  await page.evaluate(`getSelection().removeAllRanges(); ${scroller}.scrollTo(0, 0)`); await settle();
  await page.evaluate(`${list}[40].focus()`); await settle();
  console.log(`PROP ${V} 화면 밖 단추에 포커스`, await page.evaluate(`document.activeElement.innerText.split('\\n')[0] + ' top=' + Math.round(document.activeElement.getBoundingClientRect().top)`));
  for (const top of [0, 30000]) { await page.evaluate(`document.activeElement.blur(); ${scroller}.scrollTo(0, ${top})`); await settle(); await Bun.sleep(300); const { data } = await page.send('Page.captureScreenshot', { format: 'png' }); console.log(`PROP ${V} 그림 ${top}`, Bun.hash(data).toString(16), data.length); }
  await page.evaluate(`${scroller}.scrollTo(0, 0)`); await page.evaluate(`${list}[2].focus({ focusVisible: true })`); await settle(); await Bun.sleep(300); { const { data } = await page.send('Page.captureScreenshot', { format: 'png' }); console.log(`PROP ${V} 포커스 고리 그림`, Bun.hash(data).toString(16)); }
  const { nodes } = await page.send('Accessibility.getFullAXTree');
  console.log(`PROP ${V} 접근성 트리의 단추`, nodes.filter((n: any) => n.role?.value === 'button' && n.name?.value?.includes('업무 제목')).length);
  const buttons = nodes.filter((n: any) => n.role?.value === 'button');
  console.log(`PROP ${V} AX 단추 모두 ${buttons.length}, 무시된 마디 ${nodes.filter((n: any) => n.ignored).length}, 이름 없는 단추 ${buttons.filter((n: any) => !n.name?.value).length}, 보기`, JSON.stringify(buttons.slice(-2).map((n: any) => ({ name: n.name?.value, ignored: n.ignored, kids: n.childIds?.length }))));
  const { root } = await page.send('DOM.getDocument', { depth: 0 });
  const { result } = await page.send('Runtime.evaluate', { expression: `${list}[900]` });
  const part = await page.send('Accessibility.getPartialAXTree', { objectId: (result as any).objectId, fetchRelatives: false });
  console.log(`PROP ${V} AX 900번째 줄`, JSON.stringify(part.nodes.map((n: any) => ({ role: n.role?.value, name: n.name?.value, ignored: n.ignored, why: n.ignoredReasons?.map((r: any) => r.name) }))));
  await page.send('Accessibility.enable'); await settle();
  const again = (await page.send('Accessibility.getFullAXTree')).nodes.filter((n: any) => n.role?.value === 'button' && n.name?.value?.includes('업무 제목')).length;
  console.log(`PROP ${V} AX 켠 뒤 다시 ${again}`);
  const q = await page.send('Accessibility.queryAXTree', { backendNodeId: root.backendNodeId, role: 'button' });
  console.log(`PROP ${V} queryAXTree 단추 ${q.nodes.length} 이름 있는 ${q.nodes.filter((n: any) => n.name?.value?.includes('업무 제목')).length}`);
}, 90_000);
