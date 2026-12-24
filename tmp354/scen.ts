import { readdirSync, readFileSync } from 'node:fs';
import { startChrome, waitFor } from './chrome.ts';
const [host, ...labels] = process.argv.slice(2) as [string, ...string[]];
const split = host === 'prod';
const web = split ? 'http://app.tooday.test:3000' : 'http://localhost:3000', api = split ? 'http://api.tooday.test:3002' : 'http://localhost:3002', apiHere = 'http://localhost:3002';
const ok = (u: string) => waitFor(async () => { if (!(await fetch(u)).ok) throw new Error(u); });
Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: 'apps/bff', env: { PATH: process.env.PATH!, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3002', BFF_ALLOWED_ORIGINS: web }, stdout: 'ignore', stderr: 'inherit' });
await ok(`${apiHere}/ready`);
const { RedisClient } = await import('bun'); const redis = new RedisClient(process.env.REDIS_TEST_URL);
let target = 3101; let asked: string[] = []; let missing: (name: string) => boolean = () => false;
Bun.serve({ port: 3000, idleTimeout: 60, async fetch(req) {
  const u = new URL(req.url); const name = u.pathname.split('/').pop()!;
  if (u.pathname.startsWith('/assets/') && name.endsWith('.js')) { asked.push(name); if (missing(name)) return new Response('none', { status: 404 }); }
  const h = new Headers(req.headers); return fetch(`http://localhost:${target}${u.pathname}${u.search}`, { headers: h, redirect: 'manual', decompress: false } as any);
} });
const serve = async (l: string, port: number) => { const p = Bun.spawn(['node', `/tmp/out-${l}/server/index.mjs`], { env: { PATH: process.env.PATH!, PORT: String(port), NODE_ENV: 'production', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: apiHere }, stdout: 'ignore', stderr: 'inherit' }); await ok(`http://localhost:${port}/robots.txt`); return p; };
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const page = (await chrome.openPage()) as any;
await page.send('Network.enable');
await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `try{sessionStorage.docs=(+sessionStorage.docs||0)+1}catch{}` });
const acc = (name: string) => ({ email: `${crypto.randomUUID()}@tooday.app`, password: 'tooday-pass-123-xyz', name });
const post = (p: string, body: object, h = {}) => fetch(`${apiHere}/trpc/${p}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native', ...h }, body: JSON.stringify(body) });
const A = acc('하나'), B = acc('둘');
const today = new Date(Date.now()).toISOString().slice(0, 10);
for (const [a, title] of [[A, '하나의비밀업무'], [B, '둘의업무']] as const) { const r = await (await post('auth.signup', a)).json() as any; const t = await post('task.create', { id: crypto.randomUUID(), title, projectId: null, date: today, startAt: '09:00', durationMin: 30 }, { authorization: `Bearer ${r.result.data.accessToken}` }); console.log('준비', t.status); }
const fresh = async () => { missing = () => false; await redis.send('FLUSHDB', []); await page.open('about:blank'); await page.send('Network.clearBrowserCookies'); await page.send('Network.clearBrowserCache'); await page.open(`${web}/robots.txt`); await page.evaluate('sessionStorage.clear()'); asked = []; };
const cookieLogin = async (a = A) => { const r = await fetch(`${apiHere}/trpc/auth.login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: web }, body: JSON.stringify({ email: a.email, password: a.password }) }); for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); await page.send('Network.setCookie', { name: kv!.slice(0, kv!.indexOf('=')), value: kv!.slice(kv!.indexOf('=') + 1), url: api, httpOnly: true }); } };
const until = async (f: (s: any) => boolean, ms = 6000) => { try { return await waitFor(async () => { const s = await page.read(); if (!f(s)) throw new Error('x'); return s; }, ms); } catch { return { ...(await page.read()), late: true }; } };
const settle = async (ms = 700) => { await Bun.sleep(ms); return page.read(); };
const docs = () => page.evaluate('sessionStorage.docs').catch(() => '?');
const app = (s: any) => s.text.includes('인사이트'), login = (s: any) => s.path === '/login' && s.text.includes('가입하기');
const press = async (a: typeof A) => { await page.type('email', a.email); await page.type('password', a.password); await waitFor(async () => { if (!(await page.evaluate(`(()=>{const b=document.querySelector('button[type="submit"]');if(b.disabled)return false;b.click();return true})()`))) throw new Error('d'); }); };
const short = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, 70);
const say = async (l: string, n: string, s: any, extra = '') => console.log(`## ${host} | ${l} | ${n} | ${s.late ? '못 닿음 ' : ''}${s.path} "${short(s.text)}" 문서 ${await docs()} 오류 ${JSON.stringify([...new Set(s.errors)]).slice(0, 260)} ${extra}`);
for (const l of labels) {
  const files = readdirSync(`/tmp/out-${l}/public/assets`).filter((f) => f.endsWith('.js'));
  const data = files.filter((f) => readFileSync(`/tmp/out-${l}/public/assets/${f}`, 'utf8').includes('TanStackDBError'));
  const next = readdirSync(`/tmp/out-${l}+next/public/assets`).filter((f) => f.endsWith('.js'));
  console.log(`## ${l} 데이터 ${data} 새 판과 같은 이름 ${files.filter((f) => next.includes(f)).length}/${files.length}`);
  const [p, q] = [await serve(l, 3101), await serve(`${l}+next`, 3102)]; target = 3101;
  const run = async (n: string, f: () => Promise<void>) => { try { await fresh(); target = 3101; await f(); } catch (e) { console.log(`## ${host} | ${l} | ${n} | 던짐 ${String(e).slice(0, 200)}`); } };
  const openLogin = async () => { await page.open(`${web}/login`); await until(login); };
  await run('익명', async () => { for (const path of ['/', '/projects', '/signup', '/no-page']) { await fresh(); await page.open(`${web}${path}`); await settle(1200); const s = await page.read(); await say(l, `익명 ${path}`, s, `본 것에 앱 화면 ${s.seen.join().includes('인사이트')} 받은 js ${asked.length}`); } });
  await run('로그인', async () => { await openLogin(); await settle(); await say(l, '로그인 화면', await page.read(), `js ${asked.join(' ')}`); await press(A); const s = await until((s) => app(s) && s.text.includes('하나의비밀업무')); await settle(); await say(l, '로그인 → 오늘', await page.read(), `업무 ${s.text.includes('하나의비밀업무')}`);
    await page.back(); await settle(1000); await say(l, '로그인 뒤 뒤로', await page.read()); });
  await run('가입', async () => { await page.open(`${web}/signup`); await until((s) => s.text.includes('가입')); await settle(); const c = acc('셋'); await page.type('name', c.name).catch(() => {}); await page.type('email', c.email); await page.type('password', c.password); await page.evaluate(`{const p=document.querySelectorAll('input[type=password]');}`); await waitFor(async () => { if (!(await page.evaluate(`(()=>{const b=document.querySelector('button[type="submit"]');if(b.disabled)return false;b.click();return true})()`))) throw new Error('d'); }, 4000); await until(app); await settle(); await say(l, '가입 → 오늘', await page.read()); });
  await run('다시 로그인', async () => { await openLogin(); await press(A); await until((s) => s.text.includes('하나의비밀업무')); await page.evaluate(`{ window.__tag = 1 }`); await page.open(`${web}/settings`); await until((s) => s.text.includes(A.email)); await page.press('로그아웃'); await Bun.sleep(400); if ((await page.read()).path !== '/login') await page.evaluate(`[...document.querySelectorAll('button')].filter(b=>b.innerText.trim()==='로그아웃').at(-1)?.click()`); const out = await until(login); await say(l, '로그아웃', out); await page.evaluate('window.seenTexts.length = 0'); await press(B); const s = await until((s) => s.text.includes('둘의업무')); await settle(1000); const t = await page.read(); await say(l, '다른 계정으로 로그인', t, `앞 업무가 보임 ${t.seen.join().includes('하나의비밀업무')} 새 업무 ${s.text.includes('둘의업무')}`);
    await page.press('프로젝트'); await settle(500); await page.press('인사이트'); await settle(500); const w = await page.read(); await say(l, '이어서 탭 둘', w, `앞 업무 ${w.seen.join().includes('하나의비밀업무')}`); });
  await run('바로 열기', async () => { for (const path of ['/', '/today', '/projects', '/insights', '/settings', '/tasks/new', '/login']) { await fresh(); await cookieLogin(); await page.open(`${web}${path}`); await settle(1500); const s = await page.read(); await say(l, `로그인한 채 ${path}`, s, `로그인 화면이 비침 ${s.seen.join().includes('가입하기')}`); } });
  if (split) await run('로그인한 채 /login에서', async () => { await cookieLogin(); await openLogin(); await settle(); await page.press('가입하기').catch(() => page.evaluate(`document.querySelector('a[href="/signup"]').click()`)); await settle(1200); await say(l, '로그인한 채 /login에서 가입으로', await page.read()); });
  const isLate = () => { const had = new Set(asked); return (f: string) => !had.has(f); };
  // 실패
  await run('F1', async () => { await openLogin(); missing = (f) => data.includes(f) && l !== 'main'; await fresh(); missing = (f) => l !== 'main' && data.includes(f); await openLogin(); await settle(); await press(A); await settle(2500); await say(l, '데이터 묶음이 계속 404, 로그인', await page.read()); missing = () => false; await page.open(`${web}/today`); await until(app); await say(l, '  다시 열면', await page.read()); });
  await run('F1b', async () => { await openLogin(); await settle(); missing = isLate(); await press(A); await settle(2500); await say(l, '누른 뒤의 묶음이 모두 계속 404, 로그인', await page.read()); });
  await run('F1c', async () => { missing = (f) => l !== 'main' && data.includes(f); await openLogin(); await settle(); missing = () => false; await press(A); await until(app); await say(l, '미리 받기만 404, 누를 때는 됨', await page.read()); });
  await run('F1d', async () => { missing = (f) => l !== 'main' && data.includes(f); await openLogin(); await settle(); let n = 1; const late = isLate(); missing = (f) => (l === 'main' ? late(f) : data.includes(f)) && n-- > 0; await press(A); await until(app); await say(l, '미리 받기 404 + 누를 때 한 번 404', await page.read()); });
  await run('F3', async () => { await openLogin(); await settle(); target = 3102; await press(A); await until(app); await settle(); await say(l, '배포(미리 받은 뒤), 로그인', await page.read()); });
  await run('F4', async () => { missing = (f) => l !== 'main' && data.includes(f); await openLogin(); await settle(); missing = () => false; target = 3102; await press(A); await until(app); await settle(); await say(l, '배포(미리 받기 실패 뒤), 로그인', await page.read()); });
  await run('F4b', async () => { missing = (f) => l !== 'main' && data.includes(f); await openLogin(); await settle(); missing = () => false; target = 3102; await page.evaluate(`document.querySelector('a[href="/signup"]').click()`); await settle(1500); await say(l, '배포 뒤 가입 화면으로', await page.read()); });
  for (const path of ['/today', '/']) {
    await run('F5', async () => { await cookieLogin(); let n = 1; missing = (f) => data.includes(f) && n-- > 0; await page.open(`${web}${path}`); await until(app); await say(l, `로그인한 채 ${path}, 데이터가 든 묶음이 한 번 404`, await page.read(), `그 묶음 요청 ${asked.filter((f) => data.includes(f)).length}`); });
    await run('F5b', async () => { await cookieLogin(); missing = (f) => data.includes(f); await page.open(`${web}${path}`); await settle(2500); await say(l, `로그인한 채 ${path}, 데이터가 든 묶음이 계속 404`, await page.read(), `그 묶음 요청 ${asked.filter((f) => data.includes(f)).length}`); });
    await run('F5c', async () => { await cookieLogin(); await page.open(`${web}${path}`); await until(app); const first = new Set(asked); const entry = asked.find((f) => /^index-/.test(f))!; for (const f of [...first]) { await fresh(); await cookieLogin(); let n = 1; missing = (g) => g === f && n-- > 0; await page.open(`${web}${path}`); const s = await until(app, 4000); await say(l, `로그인한 채 ${path}, ${f}${data.includes(f) ? '(데이터)' : ''}${f === entry ? '(첫)' : ''} 한 번 404`, s); } });
  }
  p.kill(); q.kill(); await p.exited; await q.exited;
}
await chrome.close(); process.exit(0);
