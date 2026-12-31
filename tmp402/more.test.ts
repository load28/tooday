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

const sweep = async (name: string) => {
  const r = await page.evaluate(`(() => { const all = [...document.querySelectorAll('button, a[href], [role=button], [role=radio], [role=tab], [role=menuitem], summary, select, input[type=submit], input[type=button], input[type=checkbox]')]; const left = []; for (const e of all) { const k = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }); e.dispatchEvent(k); if (!k.defaultPrevented) left.push(e.tagName + ':' + (e.innerText || e.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ').slice(0, 20) + (e.disabled ? '(꺼짐)' : '')); } return { all: all.length, left }; })()`) as any;
  console.log(`HOLD ${V} 훑기 ${name}: 단추·링크 ${r.all}개, 막지 않는 것 ${r.left.length}개 ${r.left.slice(0, 6).join(' | ')}`);
};
const ready = (sel: string, ms = 6000) => waitFor(() => page.evaluate(`(() => { const e = ${sel}; if (!e || !Object.keys(e).some((k) => k.startsWith('__reactProps'))) throw new Error('not ready'); })()`), ms);
const click = async (find: string) => { await ready(find); await page.evaluate(`${find}.click()`); await Bun.sleep(700); };
const any = `document.querySelector('button')`;
const setup = async () => {
  const id = await signup(); const p = crypto.randomUUID(), t = crypto.randomUUID();
  await post('task.createProject', { id: p, name: '일감', color: 'blue' });
  const made = await post('task.create', { id: t, title: '업무 하나', projectId: p, date: new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10), startAt: '09:00', durationMin: 30 }) as any;
  if (made.error) throw new Error(JSON.stringify(made.error).slice(0, 300));
  return { id, p, t };
};
test('훑기', async () => {
  await page.open(`${web}/login`); await ready(any); await sweep('/login');
  await page.open(`${web}/signup`); await ready(any); await sweep('/signup');
  const { p, t } = await setup();
  const [pr] = await sql`select id from projects order by created_at desc limit 1`;
  for (const path of ['/today', '/projects', `/projects/${pr?.id ?? p}`, '/insights', '/settings', '/tasks/new', `/tasks/${t}`, '/no-such-page', `/tasks/${crypto.randomUUID()}`]) {
    await page.open(`${web}${path}`); await ready(any).catch(() => console.log('HOLD 단추 없음 ' + path)); await Bun.sleep(800); await sweep(path.replace(/[0-9a-f-]{36}/, 'id'));
  }
  const sheets: [string, string][] = [['/tasks/new', '프로젝트 없음'], ['/tasks/new', '09:'], [`/tasks/${t}`, '할 일'], [`/tasks/${t}`, '삭제'], ['/settings', '모든 기기에서 로그아웃'], ['/settings', '계정 삭제'], ['/settings', '비밀번호 변경'], ['/settings', '언어']];
  for (const [path, label] of sheets) {
    await page.open(`${web}${path}`); await ready(any); await Bun.sleep(500);
    const find = `[...document.querySelectorAll('button')].find((b) => b.innerText.includes('${label}') || (b.getAttribute('aria-label') ?? '').includes('${label}'))`; const has = await page.evaluate(`!!${find}`); if (!has) { console.log(`HOLD ${V} 없음 ${label}`); continue; }
    await click(find); await sweep(`시트 ${label}`);
  }
  await page.open(`${web}/projects`); await click(`[...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? '').includes('프로젝트'))`); await sweep('시트 새 프로젝트');
}, 240_000);
test('글자 칸에서 시작해 단추로 돌아오는 Enter', async () => {
  const { id } = await setup(); await page.open(`${web}/projects`);
  const opener = `[...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? '').includes('프로젝트'))`;
  await focus(opener); await click(opener); await page.type('name', '새 일감'); await focus(`document.querySelector('input[name=name]')`);
  console.log(`HOLD ${V} 새 프로젝트 이름 칸 1500ms: ${await hold(1000)} 여는 단추에 포커스=${await page.evaluate(`document.activeElement === ${opener}`)} DB의 프로젝트=${(await sql`select count(*)::int as n from projects where user_id = ${id}`)[0].n}`);
}, 60_000);
test('시트를 닫는 단추', async () => {
  await signup(); await page.open(`${web}/settings`); await focus(button('모든 기기에서 로그아웃')); await click(button('모든 기기에서 로그아웃')); await focus(button('취소'));
  console.log(`HOLD ${V} 시트의 취소 1500ms: ${await hold(1000)}`);
}, 60_000);
test('막힌 링크', async () => {
  await page.evaluate(`fetch('${api}/trpc/auth.logout',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:'{}'})`);
  await page.open(`${web}/login`); const link = `[...document.querySelectorAll('a')].find((a) => a.innerText.includes('가입하기'))`; await focus(link);
  await page.evaluate(`addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); }, true)`);
  console.log(`HOLD ${V} 옮겨 가지 않게 한 링크 1500ms: ${await hold(1000)}`);
}, 60_000);
const K = (type: string, k: string, vk: number, extra = {}) => page.send('Input.dispatchKeyEvent', { type, key: k, code: k === ' ' ? 'Space' : k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, text: type !== 'keyUp' && k === ' ' ? ' ' : undefined, ...extra });
const styleOf = `(() => { const l = [...document.querySelectorAll('button')].filter((b) => /scale|--press-dim/.test(b.getAttribute('style') ?? '')).map((b) => (b.innerText.trim() || b.getAttribute('aria-label')).slice(0, 14).replace(/\\n/g, ' ') + '{' + b.getAttribute('style') + '}'); return l.join(' ') || '없음'; })()`;
test('효과', async () => {
  await signup(); await page.open(`${web}/settings`); await focus(button('모든 기기에서 로그아웃'));
  const out: string[] = [];
  await key('keyDown'); await Bun.sleep(60); out.push('누름 ' + await page.evaluate(styleOf)); await Bun.sleep(440);
  for (let i = 0; i < 5 ; i++) { await key('keyDown', { autoRepeat: true }); await Bun.sleep(30); }
  await Bun.sleep(600); out.push('누르는 중 ' + await page.evaluate(styleOf)); await key('keyUp'); await Bun.sleep(700); out.push('뗀 뒤 ' + await page.evaluate(styleOf));
  console.log(`HOLD ${V} 효과 Enter: ${out.join(' / ')}`);
}, 60_000);
test('마우스·터치·짧은 키', async () => {
  for (const how of ['mouse', 'touch', 'Enter', 'Enter누르고', 'Space', 'Space누르고', 'Tab누르고']) {
    await signup(); await page.open(`${web}/settings`); const b = button('모든 기기에서 로그아웃'); await focus(b);
    await page.evaluate(`window.clicks = 0; window.kinds = []; for (const n of ['pointerdown', 'pointerup', 'pointercancel']) addEventListener(n, (e) => window.kinds.push(n + ':' + e.pointerType + ':' + e.isPrimary), true); addEventListener('click', () => window.clicks++, true); ${b}.scrollIntoView({ block: 'center' })`); await Bun.sleep(300);
    const { x, y } = await page.evaluate(`(() => { const r = ${b}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`) as any;
    let mid = '';
    if (how === 'mouse') { await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); await Bun.sleep(400); mid = await page.evaluate(styleOf) as string; await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }); }
    else if (how === 'touch') { await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await Bun.sleep(400); mid = await page.evaluate(styleOf) as string; await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
    else { const [k, vk] = how.startsWith('Space') ? [' ', 32] : how.startsWith('Tab') ? ['Tab', 9] : ['Enter', 13]; const extra = k === 'Enter' ? { text: '\r' } : {};
      await K('keyDown', k as string, vk as number, extra); await Bun.sleep(100); mid = await page.evaluate(styleOf) as string;
      if (how.includes('누르고')) for (let i = 0; i < 6; i++) { await K('keyDown', k as string, vk as number, { ...extra, autoRepeat: true }); await Bun.sleep(30); }
      await K('keyUp', k as string, vk as number); }
    await Bun.sleep(1200);
    console.log(`HOLD ${V} ${how}: clicks=${await page.evaluate('window.clicks')} ${await page.evaluate('window.kinds.join()')} 누르는 중 ${mid} / 뗀 뒤 ${await state()} ${await page.evaluate(styleOf)}`);
  }
}, 120_000);
test('화살표', async () => {
  await signup(); await page.open(`${web}/today`); await Bun.sleep(800);
  const out: string[] = [];
  await focus(`document.querySelector('[data-scope=toggle-group][data-part=item]')`); out.push((await state()));
  await K('keyDown', 'ArrowRight', 39); await Bun.sleep(150); for (let i = 0; i < 3; i++) { await K('keyDown', 'ArrowRight', 39, { autoRepeat: true }); await Bun.sleep(60); } await K('keyUp', 'ArrowRight', 39); await Bun.sleep(150); out.push(await state());
  await K('keyDown', 'ArrowLeft', 37); await Bun.sleep(150); await K('keyDown', 'ArrowLeft', 37, { autoRepeat: true }); await K('keyUp', 'ArrowLeft', 37); await Bun.sleep(150); out.push(await state());
  await key('keyDown'); await key('keyDown', { autoRepeat: true }); await key('keyDown', { autoRepeat: true }); await key('keyUp'); await Bun.sleep(600);
  out.push('고른 날=' + await page.evaluate(`document.querySelector('[data-scope=toggle-group][data-state=on]')?.innerText.replace(/\\n/g, ' ')`));
  console.log(`HOLD ${V} 주 띠 화살표와 길게 누른 Enter: ${out.join(' / ')}`);
}, 60_000);
