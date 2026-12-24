import { api, builds, names, signup, start, waitFor } from './servers.ts';
const { chrome, page } = await start();
const click = async (find: string) => {
  const p = await waitFor(async () => { const r = await page.evaluate(`(()=>{const b=${find};if(!b||b.disabled||!Object.keys(b).some(k=>k.startsWith('__reactProps')))return null;const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`); if (!r) throw new Error('없음 ' + find); return r as any; });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...p, button: 'left', clickCount: 1 }); await Bun.sleep(80); await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...p, button: 'left', clickCount: 1 });
  return p;
};
const norm = (h: string) => h.replace(/csp-nonce" content="[^"]*"/g, 'nonce').replace(/nonce="[^"]*"/g, 'nonce').replace(/\/assets\/[\w.-]+/g, '/assets/x').replace(/index-[\w-]+\.js/g, 'x').replace(/\b1[78]\d{11}\b/g, 'ts').replace(/localhost:300[03]/g, 'host');
const cookieOf = async () => ((await page.send('Network.getCookies', { urls: [builds.main] })).cookies ?? []).map((c: any) => `${c.name}=${c.value}`).join('; ');
const ssr = async (path: string, cookie: string) => {
  const get = async (b: 'main' | 'T352') => { const r = await fetch(builds[b] + path, { headers: { cookie }, redirect: 'manual' }); return { status: r.status, html: norm(await r.text()) }; };
  const [a, a2, t] = [await get('main'), await get('main'), await get('T352')];
  const body = (h: string) => h.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<link[^>]*>/g, '');
  console.log(`## 서버 HTML ${path}: ${a.status}/${t.status} 단추 ${(a.html.match(/<button/g) ?? []).length} 딤 ${(a.html.match(/press-dim/g) ?? []).length} 길이 ${a.html.length}/${t.html.length} | 보이는 부분 같음 ${body(a.html) === body(t.html)} | 전체 같음 ${a.html === t.html} (main끼리 ${a.html === a2.html})`);
  if (body(a.html) !== body(t.html)) { const [p, q] = [body(a.html), body(t.html)]; const i = [...p].findIndex((c, i) => c !== q[i]); console.log('  ', p.slice(i - 60, i + 80), '<>', q.slice(i - 60, i + 80)); }
};
for (const p of ['/login', '/signup']) await ssr(p, '');
for (const b of names) {
  await page.open(builds[b] + '/login');
  await page.type('email', 'a@tooday.app'); await page.type('password', 'x'.repeat(12));
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*auth.login*' }] });
  await click(`document.querySelector('button[type=submit]')`); await Bun.sleep(600);
  const st = () => page.evaluate(`(()=>{const T=document.querySelector('button[type=submit]');return [T.style.transform,T.getAttribute('aria-disabled'),T.disabled,getComputedStyle(T).transform]})()`);
  const loading = await st();
  const { x, y } = (await page.evaluate(`(()=>{const r=document.querySelector('button[type=submit]').getBoundingClientRect();return {x:r.x+9,y:r.y+9}})()`)) as any;
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); await Bun.sleep(500);
  const held = await st();
  await page.send('Fetch.disable'); await waitFor(async () => { if ((await st())[1]) throw new Error('아직 로딩'); });
  await Bun.sleep(400); const heldAfter = await st();
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }); await Bun.sleep(700);
  console.log(`## [${b}] 로그인 보내는 중 ${JSON.stringify(loading)} → 그때 누름 ${JSON.stringify(held)} → 답이 온 뒤 누른 채 ${JSON.stringify(heldAfter)} → 뗌 ${JSON.stringify(await st())}`);
}
await signup(page);
const cookie = await cookieOf();
for (const p of ['/today', '/projects', '/insights', '/tasks/new', '/settings']) await ssr(p, cookie);
for (const b of names) {
  const errs: unknown[] = [];
  const go = async (p: string) => { await page.open(builds[b] + p); await waitFor(async () => { if (!(await page.evaluate(`[...document.querySelectorAll('button')].some(b=>Object.keys(b).some(k=>k.startsWith('__reactProps')))`))) throw new Error(p); }); await Bun.sleep(1200); const r = await page.evaluate('({e:window.__e,p:location.pathname})') as any; errs.push([r.p, ...r.e, ...(await page.read()).errors]); };
  for (const p of ['/today', '/insights', '/settings', '/projects']) await go(p);
  await click(`[...document.querySelectorAll('button')].find(b=>b.innerText.includes('프로젝트하나'))`); await Bun.sleep(1500);
  const moved = await page.evaluate('location.pathname');
  await go('/tasks/new');
  await click(`[...document.querySelectorAll('button')].find(b=>/프로젝트/.test(b.innerText))`); await Bun.sleep(900);
  await click(`[...document.querySelectorAll('[role=dialog] button')].find(b=>b.innerText.includes('프로젝트둘'))`); await Bun.sleep(1200);
  const picked = await page.evaluate(`({open:!!document.querySelector('[role=dialog][data-state=open]'),text:[...document.querySelectorAll('button')].filter(b=>/프로젝트둘/.test(b.innerText)).length})`);
  console.log(`## [${b}] 카드 누름 → ${String(moved).replace(/[0-9a-f-]{36}/, '<id>')} | 줄 고름 ${JSON.stringify(picked)} | 콘솔과 오류 ${JSON.stringify(errs)}`);
}
await chrome.close(); process.exit(0);
