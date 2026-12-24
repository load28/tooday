import { builds, names, signup, start, waitFor, type Build } from './servers.ts';
const [target, only, times = '1'] = process.argv.slice(2) as [string, string?, string?];
const { chrome, page } = await start();
await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{
  const RP=performance.now.bind(performance),RR=requestAnimationFrame.bind(window),RC=cancelAnimationFrame.bind(window);
  let on=false,now=0,id=0;const q=new Map;
  performance.now=()=>on?now:RP();
  window.requestAnimationFrame=cb=>{if(!on)return RR(cb);q.set(--id,cb);return id};
  window.cancelAnimationFrame=i=>i<0?q.delete(i):RC(i);
  window.freeze=()=>{on=true;now=100000};
  const A=Animation.prototype,ST=Object.getOwnPropertyDescriptor(A,'startTime'),CT=Object.getOwnPropertyDescriptor(A,'currentTime'),PS=Object.getOwnPropertyDescriptor(A,'playState'),fake=new Map;window.KF=[];window.done=0;
  Object.defineProperty(A,'startTime',{...ST,get(){return fake.has(this)?fake.get(this):ST.get.call(this)},set(v){if(!on||typeof v!=='number')return ST.set.call(this,v);fake.set(this,v);this.pause();CT.set.call(this,now-v);KF.push(JSON.stringify([now-v,this.effect.getKeyframes(),this.effect.getTiming()]))}});
  Object.defineProperty(A,'playState',{...PS,get(){const p=PS.get.call(this);return fake.has(this)&&p==='paused'?'running':p}});
  window.stepTo=dt=>{now+=dt;for(const [a,v] of [...fake]){if(PS.get.call(a)==='idle'){fake.delete(a);continue}const t=now-v;if(t>=a.effect.getComputedTiming().endTime){fake.delete(a);a.finish();window.done=1}else CT.set.call(a,t)}const c=[...q.values()];q.clear();for(const f of c)f(now);return q.size};
  window.wallNow=RP;window.realFrame=()=>new Promise(r=>RR(()=>RR(r)));
})()` });
const T = {
  Button: { path: '/login', prep: '1', find: `document.querySelector('button[type="submit"]')` },
  Card: { path: '/projects', prep: '1', find: `[...document.querySelectorAll('button')].find(b=>b.innerText.includes('프로젝트하나'))` },
  Row: { path: '/tasks/new', prep: `(()=>{if(document.querySelector('[role=dialog] [style*="press-dim"]'))return 1;const b=[...document.querySelectorAll('button')].filter(b=>/프로젝트/.test(b.innerText))[0];if(!b)throw new Error('no');b.click();throw new Error('opening')})()`, find: `document.querySelector('[role=dialog] [style*="press-dim"]')` },
}[target as 'Button' | 'Card' | 'Row'];
if (target !== 'Button') await signup(page);
let x = 0, y = 0, seed = 7;
const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
const mouse = (type: string, px = x, py = y, extra = {}) => page.send('Input.dispatchMouseEvent', { type, x: px, y: py, button: 'left', clickCount: 1, ...extra });
const key = (type: string, k: string, code: number, text?: string) => page.send('Input.dispatchKeyEvent', { type, key: k, code: k === ' ' ? 'Space' : k, windowsVirtualKeyCode: code, ...(text ? { text } : {}) });
const touch = (type: string, ...pts: [number, number][]) => page.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([a, b], id) => ({ x: a, y: b, id })) });
const frames = async (n: number, dt?: number) => { const ds = Array.from({ length: n }, () => dt ?? 2 + rnd() * 30); await page.evaluate(`(async()=>{for(const d of ${JSON.stringify(ds)}){stepTo(d);await new Promise(r=>setTimeout(r));if(window.done){window.done=0;await realFrame();stepTo(0)}window.S.push(window.look())}})()`); };
const D = () => mouse('mousePressed'), U = (px = x, py = y) => mouse('mouseReleased', px, py);
const out = () => mouse('mouseMoved', 2, 2, { button: 'left', buttons: 1 }), back = () => mouse('mouseMoved', x, y, { button: 'left', buttons: 1 });
const shot = async (name: string) => { await Bun.sleep(450); await page.evaluate('realFrame().then(()=>1)'); const { data } = await page.send('Page.captureScreenshot', { format: 'png' }); shots.push([name, Bun.hash(data).toString(16)]); const s = await page.evaluate(`(()=>{const c=getComputedStyle(T);return ['transform','backgroundColor','color','opacity','outline','boxShadow','cursor','willChange','filter','touchAction','userSelect','display','width','height'].map(k=>k+'='+c[k]).join(';')+'|fv='+T.matches(':focus-visible')+'|act='+(document.activeElement===T)+'|dis='+T.disabled+'|busy='+T.getAttribute('aria-disabled')+'|anim='+T.getAnimations().filter(a=>a.effect.getKeyframes().some(k=>'transform' in k||'scale' in k||'--press-dim' in k)).length})()`); shots.push([name + ':style', s]); };
let shots: [string, string][] = [];
const SC: Record<string, () => Promise<void>> = {
  '눌렀다 뗌 60Hz': async () => { await D(); await frames(45, 1000 / 60); await shot('누름'); await U(); await frames(45, 1000 / 60); await shot('뗌'); },
  '눌렀다 뗌 120Hz': async () => { await D(); await frames(90, 1000 / 120); await U(); await frames(90, 1000 / 120); },
  '눌렀다 뗌 고르지 않은 프레임': async () => { for (let i = 0; i < 4; i++) { await D(); await frames(35); await U(); await frames(35); } },
  '한 프레임도 없이 뗌': async () => { await D(); await U(); await frames(40, 1000 / 60); },
  '빠르게 열 번': async () => { for (let i = 0; i < 10; i++) { await D(); await frames(1 + (i % 4)); await U(); await frames(1 + ((i * 3) % 5)); } await frames(45, 1000 / 60); await shot('끝'); },
  '밖에서 뗌': async () => { await D(); await frames(8, 1000 / 60); await out(); await frames(10, 1000 / 60); await shot('밖'); await U(2, 2); await frames(45, 1000 / 60); await shot('끝'); },
  '나갔다 돌아와 뗌': async () => { await D(); await frames(8, 1000 / 60); await out(); await frames(4, 1000 / 60); await back(); await frames(4, 1000 / 60); await U(); await frames(45, 1000 / 60); },
  '오른쪽 단추': async () => { await mouse('mousePressed', x, y, { button: 'right' }); await frames(10, 1000 / 60); await mouse('mouseReleased', x, y, { button: 'right' }); await frames(30, 1000 / 60); },
  '키보드 Enter': async () => { await key('keyDown', 'Tab', 9); await key('keyUp', 'Tab', 9); await page.evaluate('T.focus()'); await shot('포커스'); for (let i = 0; i < 3; i++) { await key('keyDown', 'Enter', 13, '\r'); await frames(i === 1 ? 3 : 40, 1000 / 60); if (!i) await shot('누름'); await key('keyUp', 'Enter', 13); await frames(40, i === 2 ? undefined : 1000 / 60); } await shot('뗌'); },
  '키보드 Space': async () => { await page.evaluate('T.focus()'); await key('keyDown', ' ', 32, ' '); await frames(20, 1000 / 60); await key('keyUp', ' ', 32); await frames(40, 1000 / 60); },
  '키보드 누른 채 포커스 잃음': async () => { await page.evaluate('T.focus()'); await key('keyDown', 'Enter', 13, '\r'); await frames(6, 1000 / 60); await page.evaluate('T.blur()'); await frames(40, 1000 / 60); await key('keyUp', 'Enter', 13); await frames(10, 1000 / 60); },
  '누른 채 비활성으로': async () => { await D(); await frames(6, 1000 / 60); await page.evaluate('T.disabled=true'); await U(); await frames(40, 1000 / 60); await page.evaluate('T.disabled=false'); await D(); await frames(30, 1000 / 60); await U(); await frames(45, 1000 / 60); await shot('끝'); },
  '비활성일 때 누름': async () => { await page.evaluate('T.disabled=true'); await D(); await frames(20, 1000 / 60); await shot('누름'); await U(); await frames(20, 1000 / 60); await page.evaluate('T.disabled=false'); },
  '움직임 줄이기': async () => { await D(); await frames(45, 1000 / 60); await U(); await frames(45, 1000 / 60); await shot('끝'); },
  '터치': async () => { await touch('touchStart', [x, y]); await frames(40, 1000 / 60); await touch('touchEnd'); await frames(45, 1000 / 60); await shot('끝'); },
  '터치하고 밀기': async () => { await touch('touchStart', [x, y]); await frames(5, 1000 / 60); for (let i = 1; i < 8; i++) { await touch('touchMove', [x, y - i * 12]); await frames(2, 1000 / 60); } await touch('touchEnd'); await frames(45, 1000 / 60); },
  '터치 취소': async () => { await touch('touchStart', [x, y]); await frames(12, 1000 / 60); await touch('touchCancel'); await frames(45, 1000 / 60); },
  '손가락 둘': async () => { await touch('touchStart', [x, y]); await frames(5, 1000 / 60); await touch('touchStart', [x, y], [x + 20, y]); await frames(5, 1000 / 60); await touch('touchEnd', [x, y]); await frames(10, 1000 / 60); await touch('touchEnd'); await frames(45, 1000 / 60); },
};
const run = async (b: Build, name: string) => {
  shots = []; seed = 7;
  const isTouch = /터치|손가락/.test(name);
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: name === '움직임 줄이기' ? 'reduce' : 'no-preference' }] });
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: isTouch, maxTouchPoints: 5 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
  await page.open(builds[b] + T.path);
  if (target === 'Button') { await page.type('email', 'a@tooday.app'); await page.type('password', 'x'.repeat(12)); }
  await waitFor(async () => { await page.evaluate(T.prep); if (!(await page.evaluate(`(()=>{const b=${T.find};return !!b&&!b.disabled&&Object.keys(b).some(k=>k.startsWith('__reactProps'))})()`))) throw new Error('no target'); });
  await Bun.sleep(900);
  ({ x, y } = await page.evaluate(`(()=>{const T=window.T=${T.find};window.S=[];window.EV=[];
    for(const k of ['pointerdown','pointerup','pointercancel','click','keydown','keyup','contextmenu','focusin','focusout','pointerleave'])addEventListener(k,e=>{EV.push(k+(e.key?':'+e.key:'')+(e.target===T||T.contains(e.target)?'@T':''));if(k==='click'){e.stopImmediatePropagation();e.preventDefault()}},true);
    window.look=()=>T.style.cssText+'|'+getComputedStyle(T).transform+'|'+(T.getAttribute('data-pressed')??'');
    const r=T.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`) as any);
  const html = await page.evaluate(`T.outerHTML`);
  if (!isTouch) await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await Bun.sleep(100);
  await page.evaluate(`(async()=>{freeze();await realFrame();stepTo(16);S.length=0;EV.length=0;return 1})()`);
  await SC[name]!();
  const got = await page.evaluate('({S,EV,KF,e:window.__e})');
  return { html, kf: got.KF as string[], frames: got.S as string[], events: got.EV as string[], shots, errors: [...got.e, ...(await page.read()).errors] };
};
const uniq = (xs: string[]) => new Set(xs).size;
let bad = 0;
for (const name of Object.keys(SC).filter((n) => !only || n.includes(only)).flatMap((n) => Array(+times).fill(n) as string[])) {
  const a = await run('main', name), a2 = await run('main', name), c = await run('T352', name);
  const cmp = (p: typeof a, q: typeof a) => ({ 프레임: p.frames.filter((f, i) => f !== q.frames[i]).length + Math.abs(p.frames.length - q.frames.length), 사건: JSON.stringify(p.events) === JSON.stringify(q.events), 키프레임: JSON.stringify(p.kf) === JSON.stringify(q.kf), 그림: p.shots.filter((s, i) => s[1] !== q.shots[i]?.[1]).map((s) => s[0]), html: p.html === q.html });
  const m = cmp(a, a2), t = cmp(a, c);
  const same = !t.프레임 && t.사건 && t.키프레임 && !t.그림.length && t.html && !c.errors.length;
  if (!same) bad++;
  console.log(`## ${target} ${name}: ${same ? '같음' : '다름'} | 프레임 ${a.frames.length}(서로 다른 값 ${uniq(a.frames)}) | main끼리 ${JSON.stringify(m)} | main↔T352 ${JSON.stringify(t)} | WAAPI ${a.kf.length}/${c.kf.length} | click ${c.events.filter((e) => e.startsWith('click')).length} 사건 ${c.events.length} | 오류 ${JSON.stringify([a.errors, c.errors])}`);
  if (name === '눌렀다 뗌 60Hz') { console.log('  KF', a.kf.map((k) => k.slice(0, 420)).join('\n     ')); console.log('  값', a.frames.filter((_, i) => i < 6 || (i > 44 && i < 51)).join(' // ')); console.log('  모양', a.shots.filter((s) => s[0].endsWith('style')).map((s) => s.join(' ')).join('\n      ')); }
  if (t.프레임) { const i = a.frames.findIndex((f, i) => f !== c.frames[i]); console.log('  첫 차이', i, a.frames[i], '<>', c.frames[i]); }
  if (!t.사건) console.log('  사건', a.events.join(','), '<>', c.events.join(','));
  for (const g of t.그림) if (g.endsWith('style')) console.log('  ', g, a.shots.find((s) => s[0] === g)![1], '<>', c.shots.find((s) => s[0] === g)?.[1]);
}
console.log(`## ${target} 다른 조건 ${bad}/${Object.keys(SC).length}`);
await chrome.close(); process.exit(0);
