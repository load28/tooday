import { startChrome, waitFor } from './chrome.ts';
const [only, ...labels] = process.argv.slice(2) as [string, ...string[]];
const t00 = Date.now(); const log = (m: string) => console.log(`[${Math.round((Date.now() - t00) / 1000)}s] ${m}`);
const web = 'http://localhost:3000', api = 'http://localhost:3002';
const ok = (u: string) => waitFor(async () => { if (!(await fetch(u)).ok) throw new Error(u); });
Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: 'apps/bff', env: { PATH: process.env.PATH!, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3002', BFF_ALLOWED_ORIGINS: web }, stdout: 'ignore', stderr: 'inherit' });
await ok(`${api}/ready`);
const chrome = startChrome({ origins: [web], hostsOnThisMachine: 'nothing.test' });
const page = (await chrome.openPage()) as any;
await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
const email = `${crypto.randomUUID()}@tooday.app`, password = crypto.randomUUID(), projectId = crypto.randomUUID();
const post = (p: string, input: object) => page.evaluate(`fetch('${api}/trpc/${p}',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:${JSON.stringify(JSON.stringify(input))}}).then(async r=>r.status+' '+(await r.text()).slice(0,120))`);
const mouse = (type: string, x: number, y: number, button = 'left', buttons?: number) => page.send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1, ...(buttons === undefined ? {} : { buttons }) });
const touch = (type: string, points: [number, number, number][]) => page.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id]) => ({ x, y, id })) });
const KEYS: any = { Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }, Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' }, Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }, Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 }, ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 } };
const down = (k: string, autoRepeat = false) => page.send('Input.dispatchKeyEvent', { type: KEYS[k].text ? 'keyDown' : 'rawKeyDown', autoRepeat, ...KEYS[k] });
const up = (k: string) => { const { text, ...rest } = KEYS[k]; return page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...rest }); };
const S = Bun.sleep;
const WATCH = (find: string, stopClick: boolean) => `(()=>{const b=${find};if(!b||!Object.keys(b).some(k=>k.startsWith('__reactProps')))throw new Error('no target');
 b.scrollIntoView({block:'center'});window.T=b;window.V=[];window.E=[];
 const val=()=>{const c=getComputedStyle(b);const m=c.transform;return [m==='none'||!m?1:+m.match(/\\(([^,]+)/)[1],+(c.getPropertyValue('--press-dim')||0),+(getComputedStyle(b,'::before').opacity||0)]};window.val=val;
 (function f(){V.push([performance.now(),...val()]);requestAnimationFrame(f)})();
 for(const k of ['pointerdown','pointerup','pointercancel','click','contextmenu'])addEventListener(k,e=>{E.push(k+(e.isTrusted?'':'(가짜)'));if(k==='click'&&${stopClick}){e.stopImmediatePropagation();e.preventDefault()}},true);
 const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height,html:b.outerHTML}})()`;
const at = () => page.evaluate(`val().map(x=>+x.toFixed(3)).join('/')`);
type Ctx = { x: number; y: number; w: number; h: number; mark: (n: string) => Promise<void> };
const LOGIN = { path: '/login', find: `document.querySelector('button[type="submit"]')` };
const CARD = { path: '/projects', find: `[...document.querySelectorAll('button')].find(b=>b.innerText.includes('프로젝트하나'))` };
const ROW = { path: `/projects/${projectId}`, find: `[...document.querySelectorAll('button')].find(b=>b.innerText.includes('업무 7'))` };
const PICK = `[...document.querySelectorAll('button')].filter(b=>/프로젝트/.test(b.innerText))[0]`;
const SHEET_ROW = { path: '/tasks/new', prep: `(()=>{if(!document.querySelector('[role=dialog]')){const b=${PICK};if(!b)throw new Error('no');b.click();throw new Error('opening')}})()`, find: `[...document.querySelectorAll('[role=dialog] button')].find(b=>b.innerText.includes('프로젝트하나'))` };
const HOLD = 350, REST = 500;
const cases: [string, (c: Ctx) => Promise<void>][] = [
  ['마우스 누름·뗌', async ({ x, y, mark }) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y); await S(HOLD); await mark('누름'); await mouse('mouseReleased', x, y); await S(REST); }],
  ['누른 채 밖→안→뗌', async ({ x, y, h, mark }) => { await mouse('mousePressed', x, y); await S(HOLD); await mouse('mouseMoved', x, y - h * 3, 'left', 1); await S(200); await mark('밖'); await mouse('mouseMoved', x, y, 'left', 1); await S(200); await mark('다시 안'); await mouse('mouseReleased', x, y); await S(REST); }],
  ['누른 채 밖에서 뗌', async ({ x, y, h, mark }) => { await mouse('mousePressed', x, y); await S(HOLD); await mouse('mouseMoved', x, y - h * 3, 'left', 1); await S(100); await mark('밖'); await mouse('mouseReleased', x, y - h * 3); await S(REST); }],
  ['오른쪽 단추', async ({ x, y, mark }) => { await mouse('mousePressed', x, y, 'right'); await S(HOLD); await mark('누름'); await mouse('mouseReleased', x, y, 'right'); await S(REST); }],
  ['왼쪽 누른 채 오른쪽 누르고 뗌', async ({ x, y, mark }) => { await mouse('mousePressed', x, y, 'left', 1); await S(HOLD); await mouse('mousePressed', x, y, 'right', 3); await S(150); await mark('둘 다'); await mouse('mouseReleased', x, y, 'right', 1); await S(300); await mark('오른쪽 뗌'); await mouse('mouseReleased', x, y, 'left', 0); await S(REST); }],
  ['터치', async ({ x, y, mark }) => { await touch('touchStart', [[x, y, 1]]); await S(HOLD); await mark('누름'); await touch('touchEnd', []); await S(REST); }],
  ['터치로 스크롤', async ({ x, y, mark }) => { await touch('touchStart', [[x, y, 1]]); await S(HOLD); await mark('누름'); for (let i = 1; i <= 8; i++) { await touch('touchMove', [[x, y - i * 15, 1]]); await S(16); } await S(300); await mark('미는 중'); await touch('touchEnd', []); await S(REST); }],
  ['두 손가락, 둘째를 먼저 뗌', async ({ x, y, w, mark }) => { await touch('touchStart', [[x, y, 1]]); await S(HOLD); await touch('touchStart', [[x, y, 1], [x + w / 6, y, 2]]); await S(150); await mark('둘'); await touch('touchEnd', [[x, y, 1]]); await S(300); await mark('둘째 뗌'); await touch('touchEnd', []); await S(REST); }],
  ['첫 손가락은 다른 곳, 둘째로 누름', async ({ x, y, mark }) => { await touch('touchStart', [[5, 5, 1]]); await S(50); await touch('touchStart', [[5, 5, 1], [x, y, 2]]); await S(HOLD); await mark('둘째 누름'); await touch('touchEnd', []); await S(REST); }],
  ['Enter', async ({ mark }) => { await page.evaluate('T.focus()'); await down('Enter'); await S(HOLD); await mark('누름'); await up('Enter'); await S(REST); }],
  ['Enter를 길게(반복)', async ({ mark }) => { await page.evaluate('T.focus()'); await down('Enter'); for (let i = 0; i < 12; i++) { await S(30); await down('Enter', true); } await mark('반복 중'); await up('Enter'); await S(REST); }],
  ['Enter를 누른 채 Tab', async ({ mark }) => { await page.evaluate('T.focus()'); await down('Enter'); await S(HOLD); await down('Tab'); await up('Tab'); await S(400); await mark('Tab 뒤'); await up('Enter'); await S(REST); }],
  ['Enter를 누른 채 마우스로 누르고 뗌', async ({ x, y, mark }) => { await page.evaluate('T.focus()'); await down('Enter'); await S(HOLD); await mouse('mousePressed', x, y); await S(100); await mark('둘 다'); await mouse('mouseReleased', x, y); await S(400); await mark('마우스 뗌'); await up('Enter'); await S(REST); }],
  ['마우스로 누른 채 Enter를 누르고 뗌', async ({ x, y, mark }) => { await page.evaluate('T.focus()'); await mouse('mousePressed', x, y); await S(HOLD); await down('Enter'); await S(50); await up('Enter'); await S(300); await mark('Enter 뗌'); await mouse('mouseReleased', x, y); await S(REST); }],
  ['스페이스', async ({ mark }) => { await page.evaluate('T.focus()'); await down('Space'); await S(HOLD); await mark('누름'); await up('Space'); await S(REST); }],
  ['움직임 줄이기 + 터치', async ({ x, y, mark }) => { await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }); await touch('touchStart', [[x, y, 1]]); await S(HOLD); await mark('누름'); await touch('touchEnd', []); await S(REST); await page.send('Emulation.setEmulatedMedia', { features: [] }); }],
  ['다섯 번 빠르게', async ({ x, y }) => { for (let i = 0; i < 5; i++) { await touch('touchStart', [[x, y, 1]]); await S(40); await touch('touchEnd', []); await S(40); } await S(REST); }],
];
const out: Record<string, Record<string, string>> = {}; const add = (k: string, l: string, v: string) => ((out[k] ??= {})[l] = v);
const server = async (l: string) => { const p = Bun.spawn(['node', `/tmp/out-${l}/server/index.mjs`], { env: { PATH: process.env.PATH!, PORT: '3000', NODE_ENV: 'production', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: api }, stdout: 'ignore', stderr: 'inherit' }); await ok(`${web}/robots.txt`); return p; };
const strip = (h: string) => h.replace(/ id="[^"]*"/g, '').replace(/aria-labelledby="[^"]*"/g, '');
for (const l of labels) {
  const p = await server(l);
  await page.send('Network.clearBrowserCookies');
  const run = async (name: string, t: { path: string; find: string; prep?: string }) => {
    for (const [c, go] of cases) {
      log(`${l} ${name} ${c}`);
      await page.send('Emulation.setTouchEmulationEnabled', { enabled: /터치|손가락|빠르게/.test(c), maxTouchPoints: 5 });
      await page.open(web + t.path);
      if (t === LOGIN) { await page.type('email', 'a@tooday.app'); await page.type('password', 'tooday-pass-123'); }
      if (t.prep) await waitFor(async () => { await page.evaluate(t.prep!); });
      await waitFor(async () => { if (!(await page.evaluate(`!!(${t.find})`))) throw new Error(`no ${name}`); });
      await S(500);
      const box = (await waitFor(() => page.evaluate(WATCH(t.find, true)))) as any;
      const marks: string[] = [];
      const h0 = strip(box.html);
      await go({ ...box, mark: async (n) => { marks.push(`${n} ${await at()}`); } });
      const r = (await page.evaluate(`({V,E,end:val().map(x=>+x.toFixed(3)).join('/'),html:T.outerHTML,style:T.getAttribute('style'),anim:document.getAnimations().length,sc:scrollY})`)) as any;
      const peak = (i: number) => { const v = r.V.map((s: number[]) => s[i]!); return `${Math.min(...v).toFixed(3)}~${Math.max(...v).toFixed(3)}`; };
      add(`${name} | ${c}`, l, `${marks.join(' ; ')} ; 끝 ${r.end} ; 스크롤 ${Math.round(r.sc)} ; 남은 애니메이션 ${r.anim}`);
      add(`${name} | ${c} | 폭(참고)`, l, `크기 ${peak(1)} 딤 ${peak(2)}`);
      add(`${name} | ${c} | 이벤트`, l, r.E.join(' '));
      add(`${name} | ${c} | style`, l, `앞 ${h0.match(/^<button[^>]* style="([^"]*)"/)?.[1] ?? '없음'} / 뒤 ${r.style ?? '없음'}`);
    }
  };
  log(`${l} 켜짐`);
  if (only === 'Button') { await run('Button', LOGIN); p.kill(); await p.exited; continue; }
  await page.open(`${web}/login`);
  if (l === labels[0]) {
    console.log('준비', await post('auth.signup', { email, password, name: '하나' }), await post('task.createProject', { id: projectId, name: '프로젝트하나', color: 'blue' }));
    for (let i = 1; i <= 30; i++) { const r = await post('task.create', { id: crypto.randomUUID(), projectId, title: `업무 ${i}`, date: '2026-12-30', startAt: '09:00', durationMin: 30 }); if (i === 1) console.log('업무', r); }
  } else console.log('로그인', await post('auth.login', { email, password }));
  if (only === 'Card') await run('Card', CARD); if (only === 'Row') await run('시트의 Row', SHEET_ROW); if (only === 'List') await run('목록의 Card', ROW);
  if (only !== 'rest') { p.kill(); await p.exited; continue; }

  const focus = () => page.evaluate(`(()=>{const a=document.activeElement;const c=getComputedStyle(a);return a.tagName+' '+(a.innerText||a.name||'').replace(/\\s+/g,' ').slice(0,20)+' focus-visible='+a.matches(':focus-visible')+' data='+a.hasAttribute('data-focus-visible')+' ring='+(c.boxShadow.length)+'/'+c.outlineStyle})()`);
  const sheet = () => page.evaluate(`document.querySelectorAll('[role=dialog]').length`);
  for (const held of [false, true]) {
    const k = `시트 | 프로젝트 고르기를 Enter로${held ? ' 길게' : ''}`; const s: string[] = [];
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await page.open(`${web}/tasks/new`);
    const find = `[...document.querySelectorAll('button')].filter(b=>/프로젝트/.test(b.innerText))[0]`;
    await waitFor(() => page.evaluate(`if(!(${find}))throw new Error('no')`)); await S(500);
    await waitFor(() => page.evaluate(WATCH(find, false)));
    s.push(`먼저 ${await focus()} hasFocus=${await page.evaluate('document.hasFocus()')}`);
    await page.evaluate('T.focus()'); s.push(`앞 ${await focus()}`);
    await down('Enter'); if (held) { for (let i = 0; i < 3; i++) { await S(30); await down('Enter', true); } } await S(700);
    s.push(`연 뒤 시트=${await sheet()} ${await focus()}`); await up('Enter'); await S(500);
    s.push(`뗀 뒤 시트=${await sheet()} ${await focus()} 단추 ${await at()}`);
    if (await sheet()) { await down('Escape'); await up('Escape'); await S(700); }
    s.push(`닫은 뒤 시트=${await sheet()} ${await focus()} 단추 ${await at()}`);
    add(k, l, s.join(' ; ')); add(`${k} | 이벤트`, l, ((await page.evaluate('E')) as string[]).join(' '));
  }
  {
    const s: string[] = []; const find = `[...document.querySelectorAll('[data-scope="toggle-group"][data-part="item"]')].filter(b=>/분|시간/.test(b.innerText))[0]`;
    await page.open(`${web}/tasks/new`); await waitFor(async () => { await page.evaluate(`(()=>{if(${find})return;const b=[...document.querySelectorAll('button')].filter(b=>/\\d\\d:\\d\\d|시간/.test(b.innerText))[0];if(!b)throw new Error('no time row '+[...document.querySelectorAll('button')].map(b=>b.innerText).join('|'));b.click();throw new Error('opening')})()`); }); await S(500);
    const box = (await waitFor(() => page.evaluate(WATCH(find, false)))) as any;
    const state = () => page.evaluate(`[...T.parentElement.querySelectorAll('[data-part=item]')].map(b=>b.innerText.trim()+':'+b.dataset.state+':'+b.tabIndex+(b===document.activeElement?'*':'')).join(' ')`);
    s.push(`처음 ${await state()}`); await mouse('mousePressed', box.x, box.y); await S(HOLD); s.push(`누름 ${await at()}`); await mouse('mouseReleased', box.x, box.y); await S(REST); s.push(`누른 뒤 ${await state()} ${await at()}`);
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'Enter', 'Tab']) { await down(key); await S(100); await up(key); await S(300); s.push(`${key} ${await state()} ${await focus()}`); }
    add('시간 알약 | Ark 묶음 안', l, s.join(' ; '));
  }
  {
    const s: string[] = []; await page.open(`${web}/tasks/new`); await waitFor(async () => { await page.evaluate(SHEET_ROW.prep); }); await S(500);
    await waitFor(() => page.evaluate(WATCH(SHEET_ROW.find, false))); await page.evaluate('T.focus()'); await down('Enter'); for (let i = 0; i < 2; i++) { await S(20); await down('Enter', true); } await S(700);
    s.push(`고른 뒤 시트=${await sheet()} ${await focus()} 이어짐=${await page.evaluate('T.isConnected')}`); await up('Enter'); await S(500);
    s.push(`뗀 뒤 시트=${await sheet()} ${await focus()} 애니메이션 ${await page.evaluate('document.getAnimations().length')} 줄어든 단추 ${await page.evaluate(`[...document.querySelectorAll('button')].filter(b=>!['none','matrix(1, 0, 0, 1, 0, 0)'].includes(getComputedStyle(b).transform)||+getComputedStyle(b).getPropertyValue('--press-dim')>0).length`)}`);
    add('시트의 줄을 Enter를 누른 채 고르기', l, s.join(' ; '));
  }
  {
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await page.open(`${web}/projects/${projectId}`); await waitFor(() => page.evaluate(`if(!(${ROW.find}))throw new Error('no')`)); await S(500);
    const box = (await waitFor(() => page.evaluate(WATCH(ROW.find, false)))) as any;
    await touch('touchStart', [[box.x, box.y, 1]]); await S(60); await touch('touchEnd', []); await S(1200);
    add('Row를 눌러 상세로', l, `${await page.evaluate('location.pathname.replace(/[0-9a-f-]{36}/g,"ID")')} 이어짐=${await page.evaluate('T.isConnected')} 애니메이션 ${await page.evaluate('document.getAnimations().length')}`);
  }
  p.kill(); await p.exited;
}
let differ = 0;
for (const [k, by] of Object.entries(out)) { const [a, b] = labels.map((l) => by[l]); if (a === b) console.log(`= ${k} :: ${a}`); else { differ++; console.log(`≠ ${k}`); for (const l of labels) console.log(`    ${l}: ${by[l]}`); } }
console.log('다른 것', differ, '/', Object.keys(out).length);
await chrome.close(); process.exit(0);
