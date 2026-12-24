import { spring } from '../apps/web/node_modules/framer-motion';
import { startChrome, waitFor } from './chrome.ts';

const [target, how, loads = '6', presses = '8'] = process.argv.slice(2) as [string, string, string?, string?];
const api = 'http://localhost:3002';
const labels = ['main', 'main2', 'T352'] as const;
const ports = { main: 3000, main2: 3001, T352: 3003 } as const;
const dirs = { main: 'main', main2: 'main', T352: 'T352' } as const;
const webOf = (l: (typeof labels)[number]) => `http://localhost:${ports[l]}`;
const ok = (u: string) => waitFor(async () => { if (!(await fetch(u)).ok) throw new Error(u); });
Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: 'apps/bff', env: { PATH: process.env.PATH!, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3002', BFF_ALLOWED_ORIGINS: labels.map(webOf).join(',') }, stdout: 'ignore', stderr: 'inherit' });
await ok(`${api}/ready`);
for (const l of labels) {
  Bun.spawn(['node', `/tmp/out-${dirs[l]}/server/index.mjs`], { env: { PATH: process.env.PATH!, PORT: String(ports[l]), NODE_ENV: 'production', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: api }, stdout: 'ignore', stderr: 'inherit' });
  await ok(`${webOf(l)}/robots.txt`);
}
const chrome = startChrome({ origins: labels.map(webOf), hostsOnThisMachine: 'nothing.test' });
const page = (await chrome.openPage()) as any;
const T = {
  Button: { path: '/login', prep: '1', find: `document.querySelector('button[type="submit"]')`, read: `(()=>{const m=getComputedStyle(T).transform;return m==='none'?1:+m.slice(7).split(',')[0]})()`, rest: 1, held: 0.97, opt: { stiffness: 500, damping: 30, mass: 0.6 } },
  Card: { path: '/projects', prep: '1', find: `[...document.querySelectorAll('button')].find(b=>b.innerText.includes('프로젝트하나'))`, read: `+T.style.getPropertyValue('--press-dim')`, rest: 0, held: 1, opt: { stiffness: 700, damping: 42, mass: 0.5 } },
  Row: { path: '/tasks/new', prep: `(()=>{if(document.querySelector('[role=dialog] [style*="press-dim"]'))return 1;const b=[...document.querySelectorAll('button')].filter(b=>/프로젝트/.test(b.innerText))[0];if(!b)throw new Error('no');b.click();throw new Error('opening')})()`, find: `document.querySelector('[role=dialog] [style*="press-dim"]')`, read: `+T.style.getPropertyValue('--press-dim')`, rest: 0, held: 1, opt: { stiffness: 700, damping: 42, mass: 0.5 } },
}[target as 'Button' | 'Card' | 'Row'];
await page.open(webOf('main') + '/login');
if (target !== 'Button') {
  const post = (proc: string, input: object) => page.evaluate(`fetch('${api}/trpc/${proc}',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:'${JSON.stringify(input)}'}).then(r=>r.status)`);
  console.log('가입', await post('auth.signup', { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' }), '프로젝트', await post('task.createProject', { name: '프로젝트하나', color: 'blue' }));
}
await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: how === 'reduced' ? 'reduce' : 'no-preference' }] });
await page.send('Emulation.setTouchEmulationEnabled', { enabled: how === 'touch' });
const HOLD = 550;
type Curve = [number, number][];
const curves = Object.fromEntries(labels.map((l) => [l, { down: [] as Curve[], up: [] as Curve[] }])) as Record<string, { down: Curve[]; up: Curve[] }>;
const errors: Record<string, Set<string>> = Object.fromEntries(labels.map((l) => [l, new Set<string>()]));
for (let load = 0; load < +loads; load++) {
  for (let i = 0; i < labels.length; i++) {
    const l = labels[(i + load) % labels.length]!;
    await page.open(webOf(l) + T.path);
    if (target === 'Button') { await page.type('email', 'a@tooday.app'); await page.type('password', crypto.randomUUID()); }
    await waitFor(async () => { await page.evaluate(T.prep); if (!(await page.evaluate(`(()=>{const b=${T.find};return !!b&&!b.disabled&&Object.keys(b).some(k=>k.startsWith('__reactProps'))})()`))) throw new Error('no target'); });
    await Bun.sleep(700);
    const { x, y } = await page.evaluate(`(()=>{const T=window.T=${T.find};window.S=[];window.ph=null;
      addEventListener('click',e=>{e.stopImmediatePropagation();e.preventDefault()},true);
      const on=(ph)=>(e)=>{if(e.type.startsWith('key')&&e.key!=='Enter')return;if(window.ph===ph)return;window.ph=ph;window.at=performance.now();window.S.push([ph,[]])};
      for(const k of ['pointerdown','keydown'])addEventListener(k,on('down'),true);for(const k of ['pointerup','keyup','pointercancel'])addEventListener(k,on('up'),true);
      (function f(){if(window.ph)window.S.at(-1)[1].push([performance.now()-window.at,${T.read}]);requestAnimationFrame(f)})();
      const r=T.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`) as any;
    if (how === 'keyboard') await page.evaluate('T.focus()');
    if (how === 'mouse' || how === 'reduced') await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (let k = 0; k < +presses; k++) {
      if (how === 'touch') await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      else if (how === 'keyboard') await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
      else await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await Bun.sleep(HOLD + Math.random() * 17);
      if (how === 'touch') await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else if (how === 'keyboard') await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      else await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      await Bun.sleep(HOLD + Math.random() * 17);
    }
    for (const [ph, c] of (await page.evaluate('S')) as ['down' | 'up', Curve][]) curves[l]![ph].push(c);
    for (const e of (await page.read()).errors) errors[l]!.add(e.slice(0, 200));
  }
}
const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]!; };
const at = (c: Curve, t: number) => { const i = c.findIndex(([x]) => x >= t); if (i < 0) return c.at(-1)?.[1] ?? NaN; if (i === 0) return c[0]![1]; const [a, b] = [c[i - 1]!, c[i]!]; return a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]); };
const grid = Array.from({ length: 36 }, (_, i) => 30 + i * 10);
const diff = (a: Curve, b: Curve) => Math.max(...grid.map((t) => Math.abs(at(a, t) - at(b, t))));
for (const ph of ['down', 'up'] as const) {
  const [from, to] = ph === 'down' ? [T.rest, T.held] : [T.held, T.rest];
  const g = (spring as any)({ keyframes: [from, to], velocity: 0, ...T.opt });
  const step = target === 'Button' ? 0.1 : 1;
  const ref = Array.from({ length: 700 / step }, (_, n) => g.next(n * step).value as number);
  console.log(`## ${target} ${how} ${ph === 'down' ? '누름' : '뗌'}`);
  for (const l of labels) {
    const residual: number[] = [], start: number[] = [], inner: number[] = [], gap: number[] = [], end: number[] = [];
    for (const c of curves[l]![ph]) {
      const offs: number[] = [];
      c.forEach(([t, v], i) => {
        if (i > 0) gap.push(t - c[i - 1]![0]);
        if (v === from || v === to) return;
        let best = 0;
        for (let n = 0; n < ref.length; n++) { const d = Math.abs(ref[n]! - v), b = Math.abs(ref[best]! - v); if (d < b - 1e-12 || (Math.abs(d - b) < 1e-12 && Math.abs(n * step - t) < Math.abs(best * step - t))) best = n; }
        residual.push(Math.abs(ref[best]! - v)); if (best * step < 45) offs.push(t - best * step);
      });
      if (offs.length) { start.push(q(offs, 0.5)); inner.push(Math.max(...offs) - Math.min(...offs)); }
      end.push(c.at(-1)![1]);
    }
    console.log(`${l.padEnd(6)} 누른 횟수 ${curves[l]![ph].length} | 식과의 차이 최대 ${Math.max(...residual).toExponential(2)} (점 ${residual.length}) | 이벤트→시작 ms 10/50/90% ${[0.1, 0.5, 0.9].map((p) => q(start, p).toFixed(2)).join(' / ')} 최대 ${Math.max(...start).toFixed(2)} | 한 번 안의 흔들림 50/90% ${q(inner, 0.5).toFixed(2)} / ${q(inner, 0.9).toFixed(2)}ms | 프레임 50/99% ${q(gap, 0.5).toFixed(1)} / ${q(gap, 0.99).toFixed(1)} | 끝 ${[...new Set(end)].join(',')}`);
  }
  const pairs = (a: Curve[], b: Curve[]) => a.flatMap((x) => b.map((y) => diff(x, y)));
  const C = (l: string) => curves[l]![ph];
  for (const [n, d] of [['main ↔ main2', pairs(C('main'), C('main2'))], ['main ↔ T352', pairs(C('main'), C('T352'))], ['main2 ↔ T352', pairs(C('main2'), C('T352'))]] as const)
    console.log(`  옛 방법 ${n}: 쌍 ${d.length} | 50/90/99% ${[0.5, 0.9, 0.99].map((p) => q(d, p).toFixed(4)).join(' / ')} | 최대 ${Math.max(...d).toFixed(4)} | 0.0205 넘음 ${((d.filter((x) => x > 0.0205).length / d.length) * 100).toFixed(1)}%`);
}
console.log('오류', Object.fromEntries(Object.entries(errors).map(([l, e]) => [l, [...e]])));
await chrome.close(); process.exit(0);
