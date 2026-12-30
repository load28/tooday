import { startChrome, waitFor } from './chrome.ts';
const [mode, ...labels] = process.argv.slice(2) as [string, ...string[]];
const web = 'http://localhost:3000', api = 'http://localhost:3002';
const med = (x: number[]) => [...x].sort((a, b) => a - b)[Math.floor(x.length / 2)]!;
const ok = (u: string) => waitFor(async () => { if (!(await fetch(u)).ok) throw new Error(u); });
Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: 'apps/bff', env: { PATH: process.env.PATH!, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3002', BFF_ALLOWED_ORIGINS: web }, stdout: 'ignore', stderr: 'inherit' });
await ok(`${api}/ready`);
const serve = async (l: string) => { const p = Bun.spawn(['node', `/tmp/out-${l}/server/index.mjs`], { env: { PATH: process.env.PATH!, PORT: '3000', NODE_ENV: 'production', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: api }, stdout: 'ignore', stderr: 'inherit' }); await ok(`${web}/robots.txt`); return p; };
const chrome = startChrome({ origins: [web], hostsOnThisMachine: 'nothing.test' });
const page = (await chrome.openPage()) as any;
await page.send('Network.enable');
const READY = `(function w(){const i=document.querySelector('input[name="email"]');if(i&&Object.keys(i).some(k=>k.startsWith('__reactProps')))window.readyAt=performance.now();else setTimeout(w,5)})()`;
await page.send('Page.addScriptToEvaluateOnNewDocument', { source: READY });
if (mode.startsWith('time')) {
  for (const [net, mbps, rtt, cpu] of [([['1.6Mbps/150ms', 1.6, 150, 1], ['1.6Mbps/150ms CPU 4배 느림', 1.6, 150, 4], ['제한 없음 CPU 4배 느림', 0, 0, 4]] as const)[Number(mode.slice(4))]!]) {
    const got: Record<string, { ready: number[]; b: number[]; s: number[] }> = {};
    for (let round = 0; round < 4; round++) for (const l of labels) {
      const p = await serve(l); const g = (got[l] ??= { ready: [], b: [], s: [] });
      for (let i = 0; i < 4; i++) {
        await page.send('Network.clearBrowserCache');
        await page.send('Network.emulateNetworkConditions', { offline: false, latency: rtt, downloadThroughput: mbps ? mbps * 125_000 : -1, uploadThroughput: mbps ? 94_000 : -1 });
        await page.send('Emulation.setCPUThrottlingRate', { rate: cpu });
        await page.open(`${web}/login`);
        const r = await waitFor(async () => { const v = await page.evaluate(`window.readyAt ? ({ready: window.readyAt, b: performance.getEntriesByType('resource').filter(e=>e.name.endsWith('.js')).reduce((s,e)=>s+e.encodedBodySize,0)}) : null`); if (!v) throw new Error('no'); return v; }, 60_000) as any;
        if (i > 0) { g.ready.push(r.ready); g.b.push(r.b); }
      }
      p.kill(); await p.exited;
    }
    for (const l of labels) console.log(`## ${net} | ${l} | 입력을 받음 가운데 ${Math.round(med(got[l]!.ready))}ms (${Math.round(Math.min(...got[l]!.ready))}~${Math.round(Math.max(...got[l]!.ready))}) n=${got[l]!.ready.length} | JS ${med(got[l]!.b)}바이트`);
  }
} else {
  const TARGETS = {
    'Button(크기)': { path: '/login', prep: '1', find: `document.querySelector('button[type="submit"]')` },
    'Card(딤)': { path: '/projects', prep: '1', find: `[...document.querySelectorAll('button')].find(b=>b.innerText.includes('프로젝트하나'))` },
    'Row(딤)': { path: '/tasks/new', prep: `(()=>{if([...document.querySelectorAll('[role=dialog] button')].find(b=>getComputedStyle(b).getPropertyValue('--press-dim')!==''))return 1;const b=[...document.querySelectorAll('button')].filter(b=>/프로젝트/.test(b.innerText))[0];if(!b)throw new Error('no '+[...document.querySelectorAll('button')].map(b=>b.innerText).join('|'));b.click();throw new Error('opening')})()`, find: `[...document.querySelectorAll('[role=dialog] button')].find(b=>getComputedStyle(b).getPropertyValue('--press-dim')!=='')` },
  };
  const curves: Record<string, Record<string, [number, number][][]>> = {}, marks: Record<string, Record<string, string>> = {};
  const account = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' };
  for (const l of labels) {
    const p = await serve(l);
    for (const [name, t] of Object.entries(TARGETS)) { if (mode === 'button' && !name.startsWith('Button')) continue;
      if (name.startsWith('Card') && l === labels[0]) {
        const post = (proc: string, input: object) => page.evaluate(`fetch('${api}/trpc/${proc}',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:'${JSON.stringify(input)}'}).then(r=>r.status)`);
        console.log('가입', await post('auth.signup', account), '프로젝트', await post('task.createProject', { name: '프로젝트하나', color: 'blue' }));
      }
      if (name.startsWith('Button')) { await page.send('Network.clearBrowserCookies'); } 
      for (const how of ['마우스', '터치', '키보드 Enter', '마우스+움직임 줄이기']) for (let rep = 0; rep < 3; rep++) {
        if (!name.startsWith('Button') && l !== labels[0] && rep === 0 && how === '마우스' && name.startsWith('Card')) await page.evaluate(`fetch('${api}/trpc/auth.login',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:'${JSON.stringify({ email: account.email, password: account.password })}'}).then(r=>r.status)`);
        await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: how.includes('줄이기') ? 'reduce' : 'no-preference' }] });
        await page.send('Emulation.setTouchEmulationEnabled', { enabled: how === '터치' });
        await page.open(web + t.path);
        if (name.startsWith('Button')) { await page.type('email', 'a@tooday.app'); await page.type('password', 'tooday-pass-123'); }
        const box = await waitFor(async () => { await page.evaluate(t.prep); const r = await page.evaluate(`(()=>{const b=${t.find};if(!b||!Object.keys(b).some(k=>k.startsWith('__reactProps')))return null;const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,html:b.outerHTML}})()`); if (!r) throw new Error('no target ' + name); return r; }) as any;
        await Bun.sleep(500);
        const b2 = await page.evaluate(`(()=>{const b=${t.find};window.T=b;if(b.disabled)throw new Error('disabled');const r=b.getBoundingClientRect();window.S={down:[],up:[]};window.at=null;window.ph=null;
          addEventListener('click',e=>{e.stopImmediatePropagation();e.preventDefault()},true);
          const on=(ph)=>(e)=>{if(e.type.startsWith('key')&&e.key!=='Enter')return;if(ph==='down'&&window.ph==='down')return;window.ph=ph;window.at=performance.now()};
          for(const k of ['pointerdown','keydown'])addEventListener(k,on('down'),true);for(const k of ['pointerup','keyup','pointercancel'])addEventListener(k,on('up'),true);
          (function f(){if(window.ph){const m=getComputedStyle(b).transform;const s=m==='none'?1:+m.match(/\\(([^,]+)/)[1];const d=+(getComputedStyle(b).getPropertyValue('--press-dim')||0);window.S[window.ph].push([performance.now()-window.at,${name.startsWith('Button') ? 's' : 'd'}])}requestAnimationFrame(f)})();
          return {x:r.x+r.width/2,y:r.y+r.height/2}})()`) as any;
        void box; const { x, y } = b2; (marks[name] ??= {})[l] = box.html;
        if (how === '터치') { await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await Bun.sleep(400); await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
        else if (how.startsWith('키보드')) { await page.evaluate('T.focus()'); await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await Bun.sleep(400); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); }
        else { await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); await Bun.sleep(400); await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }); }
        await Bun.sleep(450);
        const s = await page.evaluate('S') as any; console.log('.', l, name, how, rep, s.down.length, s.up.length, Math.round(performance.now()/1000)+'s');
        for (const ph of ['down', 'up']) ((curves[`${name} ${how} ${ph === 'down' ? '누름' : '뗌'}`] ??= {})[l] ??= []).push(s[ph]);
      }
    }
    p.kill(); await p.exited;
  }
  const at = (c: [number, number][], t: number) => { let i = c.findIndex(([x]) => x >= t); if (i < 0) return c.at(-1)?.[1] ?? NaN; if (i === 0) return c[0]![1]; const [a, b] = [c[i - 1]!, c[i]!]; return a[1] + (b[1] - a[1]) * (t - a[0]) / (b[0] - a[0]); };
  const grid = Array.from({ length: 36 }, (_, i) => 30 + i * 10);
  const diff = (a: [number, number][], b: [number, number][]) => Math.max(...grid.map((t) => Math.abs(at(a, t) - at(b, t))));
  for (const [k, by] of Object.entries(curves)) {
    const [m, n] = labels.map((l) => by[l]!) as any; const same = Math.max(diff(m[0], m[1]), diff(m[1], m[2]), diff(m[0], m[2])), cross = Math.max(...m.flatMap((a: any) => n.map((b: any) => diff(a, b))));
    const ex = (c: any) => c.map((r: any) => `${Math.min(...r.map((v: any) => v[1])).toFixed(3)}~${Math.max(...r.map((v: any) => v[1])).toFixed(3)}→${r.at(-1)?.[1].toFixed(3)}`)[0];
    console.log(`## ${k} | main ${ex(m)} | ${labels[1]} ${ex(n)} | main끼리 차이 ${same.toFixed(4)} | 서로 차이 ${cross.toFixed(4)}`);
  }
  const { spring } = await import(Bun.resolveSync('framer-motion/dom', process.cwd() + '/apps/web'));
  const table = (o: object, from: number, to: number) => { const g = (spring as any)({ keyframes: [from, to], ...o }); return Array.from({ length: 1500 }, (_, t) => g.next(t).value as number); };
  const DIM = { stiffness: 700, damping: 42, mass: 0.5 }, SIZE = { stiffness: 500, damping: 30, mass: 0.6 };
  for (const [k, by] of Object.entries(curves)) for (const l of labels) {
    const isSize = k.startsWith('Button'), down = k.endsWith('누름'), rest = isSize ? 1 : 0, held = isSize ? 0.97 : 1;
    const T = table(isSize ? SIZE : DIM, down ? rest : held, down ? held : rest); let far = 0; const lags: number[] = [];
    for (const run of by[l]!) for (const [t, v] of run) { let best = 0; for (let i = 0; i < T.length; i++) if (Math.abs(T[i]! - v) < Math.abs(T[best]! - v)) best = i; far = Math.max(far, Math.abs(T[best]! - v)); if (best > 5 && best < 60) lags.push(t - best); }
    console.log(`## 스프링과 ${k} | ${l} | 1ms 표에서 가장 먼 값 ${far.toFixed(5)} | 이벤트부터 시작까지 가운데 ${med(lags).toFixed(1)}ms n=${lags.length}`);
  }
  const strip = (h: string) => h.replace(/ x1l54gi8/g, '').replace(/ style="--press-dim: ?0;?"/g, '').replace(/ style=""/g, '').replace(/ id="[^"]*"/g, '').replace(/opacity: [\d.]+/g, '');
  for (const [k, by] of Object.entries(marks)) console.log(`## ${k} 단추의 HTML 같음 ${strip(by[labels[0]!]!) === strip(by[labels[1]!]!)}`, strip(by[labels[0]!]!) === strip(by[labels[1]!]!) ? '' : by);
}
await chrome.close(); process.exit(0);
