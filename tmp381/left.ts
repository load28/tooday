import { startChrome, waitFor } from './chrome.ts';
const l = process.argv[2]!;
const web = 'http://localhost:3000', api = 'http://localhost:3002';
const ok = (u: string) => waitFor(async () => { if (!(await fetch(u)).ok) throw new Error(u); });
Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: 'apps/bff', env: { PATH: process.env.PATH!, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3002', BFF_ALLOWED_ORIGINS: web }, stdout: 'ignore', stderr: 'inherit' });
await ok(`${api}/ready`);
Bun.spawn(['node', `/tmp/out-${l}/server/index.mjs`], { env: { PATH: process.env.PATH!, PORT: '3000', NODE_ENV: 'production', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: api }, stdout: 'ignore', stderr: 'inherit' });
await ok(`${web}/robots.txt`);
const chrome = startChrome({ origins: [web], hostsOnThisMachine: 'nothing.test' });
const page = (await chrome.openPage()) as any;
const open = async () => {
  await page.open(`${web}/login`);
  await page.type('email', 'a@tooday.app'); await page.type('password', 'tooday-pass-123');
  await Bun.sleep(300);
  return page.evaluate(`(()=>{const b=document.querySelector('button[type="submit"]');window.T=b;window.S=[];const t0=performance.now();(function f(){const m=getComputedStyle(b).transform;S.push([Math.round(performance.now()-t0),m==='none'?1:+m.match(/\\(([^,]+)/)[1],b.hasAttribute('data-loading')]);requestAnimationFrame(f)})();const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`) as any;
};
const key = (type: string) => page.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
const mouse = (type: string, x: number, y: number) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
const count = async () => { const { result } = await page.send('Runtime.evaluate', { expression: 'window' }); const { listeners } = await page.send('DOMDebugger.getEventListeners', { objectId: result.objectId }); return listeners.filter((x: any) => /^(pointer|key|blur)/.test(x.type)).map((x: any) => x.type).sort().join(','); };
const scale = () => page.evaluate('S.at(-1)[1]');
const steps = (s: [number, number, boolean][]) => { const out: string[] = []; let prev = ''; for (const [t, v, load] of s) { const k = `${v >= 0.9995 ? '1' : v <= 0.9705 ? '0.97' : '사이'}${load ? ' 로딩' : ''}`; if (k !== prev) out.push(`${t}ms ${k}`); prev = k; } return out.join(' → '); };

let at = await open();
const before = await count();
await mouse('mouseMoved', at.x, at.y); await mouse('mousePressed', at.x, at.y); await Bun.sleep(400);
const held = await scale(), during = await count();
await page.evaluate(`document.querySelector('a[href*="signup"]').click()`);
await waitFor(async () => { if (await page.evaluate('T.isConnected')) throw new Error('still'); });
await Bun.sleep(1000);
console.log(`LEFT ${l} 누른 채 사라짐: 누름 ${held} | 앞 [${before}] 동안 [${during}] 뒤 [${await count()}] | 남은 애니메이션 ${await page.evaluate('document.getAnimations().length + T.getAnimations().length')}`);
await mouse('mouseReleased', at.x, at.y);

await open(); await page.evaluate('T.focus()'); await key('keyDown'); await Bun.sleep(1500); await key('keyUp'); await Bun.sleep(600);
console.log(`LEFT ${l} Enter를 누른 채 로딩: ${steps(await page.evaluate('S'))}`);

at = await open(); await page.evaluate(`addEventListener('click',e=>{e.stopImmediatePropagation();e.preventDefault()},true);T.focus()`); await key('keyDown'); await Bun.sleep(400);
await page.evaluate('T.disabled=true'); await Bun.sleep(100); await key('keyUp'); await Bun.sleep(700);
console.log(`LEFT ${l} Enter를 누른 채 disabled: ${steps(await page.evaluate('S'))}`);

at = await open(); await mouse('mouseMoved', at.x, at.y); await mouse('mousePressed', at.x, at.y); await Bun.sleep(400); await mouse('mouseMoved', 5, 5); await Bun.sleep(300); const outside = await scale(); await mouse('mouseReleased', 5, 5); await Bun.sleep(600);
console.log(`LEFT ${l} 밖에서 떼기: 나간 동안 ${outside}, 뗀 뒤 ${await scale()}`);
await chrome.close(); process.exit(0);
