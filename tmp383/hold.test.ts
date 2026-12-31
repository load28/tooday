import { afterAll, beforeAll, test } from 'bun:test';
import { join } from 'node:path';
import { SQL } from 'bun';
import { startChrome, waitFor } from './chrome.ts';
const repo = join(import.meta.dir, '..');
const V = process.env.VARIANT ?? '?';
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

const focus = (find: string) => waitFor(() => page.evaluate(`(() => { const e = ${find}; if (!e) throw new Error('none'); if (!Object.keys(e).some((k) => k.startsWith('__reactProps'))) throw new Error('not ready'); e.focus(); if (document.activeElement !== e) throw new Error('no focus'); })()`));
const button = (text: string) => `[...document.querySelectorAll('button')].find((b) => b.innerText.trim() === '${text}' || b.innerText.includes('${text}'))`;
const key = (type: string, extra = {}) => page.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: type === 'keyUp' ? undefined : '\r', ...extra });
const state = () => page.evaluate(`JSON.stringify({ path: location.pathname, sheet: document.querySelector('[role=dialog]')?.innerText.split('\\n')[0] ?? null, focus: document.activeElement?.innerText?.trim().split('\\n').join(' ').slice(0, 30) ?? null })`);
async function hold(ms: number) {
  await page.evaluate(`window.log = window.log ?? []; window.clicks = 0; window.sheets = 0; window.counting ??= (addEventListener('click', () => window.clicks++, true), new MutationObserver((l) => { for (const m of l) for (const n of m.addedNodes) if (n.querySelector?.('[role=dialog]') || n.matches?.('[role=dialog]')) window.sheets++; }).observe(document.body, { childList: true, subtree: true }), 1)`);
  await key('keyDown');
  await Bun.sleep(100); const first = await state();
  await Bun.sleep(400);
  const started = performance.now();
  while (performance.now() - started < ms) { await key('keyDown', { autoRepeat: true }); await Bun.sleep(30); }
  await key('keyUp'); await Bun.sleep(1500);
  return `누른 직후 ${first} / 뗀 뒤 ${await state()} clicks=${await page.evaluate('window.clicks')} sheets=${await page.evaluate('window.sheets')}`;
}
async function signup() {
  await page.open(`${web}/login`);
  await waitFor(async () => { if (!(await page.read()).text.includes('가입하기')) throw new Error('x'); });
  const email = `${crypto.randomUUID()}@tooday.app`;
  await post('auth.signup', { email, password: crypto.randomUUID(), name: '하나' });
  const [{ id }] = await sql`select id from users where email = ${email}`;
  return id;
}
const sessions = async (userId: string) => (await sql`select sessions_valid_after::text as v from users where id = ${userId}`)[0]?.v;
for (const ms of [0, 300]) {
  test(`모든 기기 ${ms}`, async () => {
    const id = await signup(); await page.open(`${web}/settings`); await focus(button('모든 기기에서 로그아웃'));
    const before = await sessions(id);
    console.log(`HOLD ${V} 모든 기기에서 로그아웃 ${500 + ms}ms: ${await hold(ms)} 서버에서 폐기됨=${before !== (await sessions(id))}`);
  }, 60_000);
  test(`로그아웃 ${ms}`, async () => {
    await signup(); await page.open(`${web}/settings`); await focus(`[...document.querySelectorAll('button')].find((b) => b.innerText.trim() === '로그아웃')`);
    console.log(`HOLD ${V} 로그아웃 ${500 + ms}ms: ${await hold(ms)}`);
  }, 60_000);
  test(`계정 삭제 ${ms}`, async () => {
    await signup(); await page.open(`${web}/settings`); await focus(button('계정 삭제'));
    console.log(`HOLD ${V} 계정 삭제 ${500 + ms}ms: ${await hold(ms)}`);
  }, 60_000);
  test(`상태 ${ms}`, async () => {
    await signup(); const id = crypto.randomUUID();
    await post('task.create', { id, title: '업무 하나', date: '2026-12-31', startAt: '09:00', durationMin: 30 });
    await post('task.update', { id, patch: { status: 'done' } });
    await page.open(`${web}/tasks/${id}`); await focus(button('완료'));
    const line = await hold(ms); const [row] = await sql`select status from tasks where id = ${id}`;
    console.log(`HOLD ${V} 상태(완료) 고르기 ${500 + ms}ms: ${line} DB의 상태=${row.status}`);
  }, 60_000);
}
test('프로젝트 시트', async () => {
  await signup(); await page.open(`${web}/tasks/new`); await focus(button('프로젝트 없음'));
  console.log(`HOLD ${V} 새 업무의 프로젝트 1500ms: ${await hold(1000)}`);
}, 60_000);

const pressKey = (type: string, k: string, vk: number, extra = {}) => page.send('Input.dispatchKeyEvent', { type, key: k, code: k === ' ' ? 'Space' : k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, text: type !== 'keyUp' && k === ' ' ? ' ' : undefined, ...extra });
async function repeatKey(k: string, vk: number, times: number) {
  const seen: unknown[] = [];
  await pressKey('keyDown', k, vk); await Bun.sleep(150); seen.push(await state());
  for (let i = 0; i < times; i++) { await pressKey('keyDown', k, vk, { autoRepeat: true }); await Bun.sleep(60); }
  seen.push(await state()); await pressKey('keyUp', k, vk); await Bun.sleep(800); seen.push(await state());
  return seen.join(' / ');
}
const count = () => page.evaluate(`window.clicks = 0; window.submits = 0; addEventListener('click', () => window.clicks++, true); addEventListener('submit', () => window.submits++, true); 0`);
const counted = () => page.evaluate(`'clicks=' + window.clicks + ' submits=' + window.submits`);
test('짧은 Enter', async () => {
  await signup(); await page.open(`${web}/settings`); await focus(button('모든 기기에서 로그아웃')); await count();
  await key('keyDown'); await Bun.sleep(80); await key('keyUp'); await Bun.sleep(800);
  const opened = await state();
  await key('keyDown'); await Bun.sleep(80); await key('keyUp'); await Bun.sleep(1500);
  console.log(`HOLD ${V} 짧은 Enter 두 번: ${opened} / ${await state()}`);
}, 60_000);
test('Space', async () => {
  await signup(); await page.open(`${web}/settings`); await focus(button('모든 기기에서 로그아웃')); await count();
  console.log(`HOLD ${V} Space 누르고 있기: ${await repeatKey(' ', 32, 15)} ${await counted()}`);
}, 60_000);
test('화살표와 Tab', async () => {
  await signup(); await page.open(`${web}/tasks/new`); await focus(button('09:')); 
  await key('keyDown'); await key('keyUp'); await Bun.sleep(800);
  await focus(`[...document.querySelectorAll('[role=dialog] button')].find((b) => b.innerText.trim() === '30분')`); await count();
  console.log(`HOLD ${V} 알약에서 ArrowRight 두 번 되풀이: ${await repeatKey('ArrowRight', 39, 2)} ${await counted()}`);
  console.log(`HOLD ${V} Tab 두 번 되풀이: ${await repeatKey('Tab', 9, 2)} ${await counted()}`);
}, 60_000);
test('링크', async () => {
  await page.evaluate(`fetch('${api}/trpc/auth.logout',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:'{}'})`);
  await page.open(`${web}/login`); await focus(`[...document.querySelectorAll('a')].find((a) => a.innerText.includes('가입하기'))`);
  console.log(`HOLD ${V} 링크가 된 단추(가입하기) 1500ms: ${await hold(1000)}`);
}, 60_000);
test('글자 칸', async () => {
  const id = await signup(); await page.open(`${web}/today`); await focus(`document.querySelector('button[aria-label="태스크 추가"], button[aria-label*="추가"]')`);
  console.log(`HOLD ${V} 오늘의 업무 추가 단추 1500ms: ${await hold(1000)} 화면=${((await page.read()).text as string).split('\n').join(' ').slice(0, 160)}`);
  await page.open(`${web}/tasks/new`); await page.type('title', '업무 하나'); await focus(`document.querySelector('input[name="title"]')`); await count();
  console.log(`HOLD ${V} 제목 칸에서 1500ms: ${await hold(1000)} ${await counted()} DB의 업무=${(await sql`select count(*)::int as n from tasks where user_id = ${id}`)[0].n}`);
}, 60_000);
