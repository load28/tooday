import { readdirSync, readFileSync } from 'node:fs';
import { startChrome, waitFor } from './chrome.ts';
const [host, ...labels] = process.argv.slice(2) as [string, ...string[]];
const split = host === 'prod';
const web = split ? 'http://app.tooday.test:3000' : 'http://localhost:3000', api = split ? 'http://api.tooday.test:3002' : 'http://localhost:3002', here = 'http://localhost:3002';
const ok = (u: string) => waitFor(async () => { if (!(await fetch(u)).ok) throw new Error(u); });
Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: 'apps/bff', env: { PATH: process.env.PATH!, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3002', BFF_ALLOWED_ORIGINS: web }, stdout: 'ignore', stderr: 'inherit' });
await ok(`${here}/ready`);
const redis = new Bun.RedisClient(process.env.REDIS_TEST_URL);
let asked: string[] = [], docs = 0, delay = 0; let missing: (n: string) => boolean = () => false; let slow: (n: string) => boolean = () => false;
Bun.serve({ port: 3000, idleTimeout: 60, async fetch(req) {
  const u = new URL(req.url), n = u.pathname.split('/').pop()!;
  if (req.headers.get('sec-fetch-dest') === 'document') docs++;
  if (u.pathname.startsWith('/assets/') && n.endsWith('.js')) { asked.push(n); if (missing(n)) return new Response('none', { status: 404 }); if (slow(n)) await Bun.sleep(delay); }
  return fetch(`http://localhost:3101${u.pathname}${u.search}`, { headers: new Headers(req.headers), redirect: 'manual', decompress: false } as any);
} });
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const page = (await chrome.openPage()) as any; await page.send('Network.enable');
const acc = (name: string) => ({ email: `${crypto.randomUUID()}@tooday.app`, password: 'tooday-pass-123-xyz', name });
const post = (p: string, body: object, h = {}) => fetch(`${here}/trpc/${p}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native', ...h }, body: JSON.stringify(body) });
const A = acc('하나'); const today = new Date().toISOString().slice(0, 10);
{ const r = (await (await post('auth.signup', A)).json()) as any; const t = await post('task.create', { id: crypto.randomUUID(), title: '하나의비밀업무', projectId: null, date: today, startAt: '09:00', durationMin: 30 }, { authorization: `Bearer ${r.result.data.accessToken}` }); console.log('준비', t.status); }
const fresh = async () => { missing = slow = () => false; await redis.send('FLUSHDB', []); await page.open('about:blank'); await page.send('Network.clearBrowserCookies'); await page.send('Network.clearBrowserCache'); await page.open(`${web}/robots.txt`); await page.evaluate('sessionStorage.clear()'); asked = []; docs = 0; };
const cookieLogin = async () => { const r = await fetch(`${here}/trpc/auth.login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: web }, body: JSON.stringify({ email: A.email, password: A.password }) }); for (const c of r.headers.getSetCookie()) { const kv = c.split(';')[0]!; await page.send('Network.setCookie', { name: kv.slice(0, kv.indexOf('=')), value: kv.slice(kv.indexOf('=') + 1), url: api, httpOnly: true }); } };
const look = async (ms = 2500) => { await Bun.sleep(ms); const s = await page.read(); const live = await page.evaluate(`[...document.querySelectorAll('a,button')].some((e)=>Object.keys(e).some((k)=>k.startsWith('__reactProps')))`); const t = s.text.replace(/\s+/g, ' ').trim(); return `${s.path} ${t === '' ? '빈 화면' : `"${t.slice(0, 60)}"`} 누를 수 있음=${live} 문서 ${docs} ${JSON.stringify([...new Set(s.errors)]).slice(0, 170)}`; };
const say = (l: string, n: string, s: string) => console.log(`## ${host} | ${l} | ${n} | ${s}`);
for (const l of labels) {
  const dir = `/tmp/out-${l}/public/assets`, src = (f: string) => readFileSync(`${dir}/${f}`, 'utf8');
  const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
  const data = files.filter((f) => src(f).includes('TanStackDBError'));
  const kind = (f: string) => `${f}${data.includes(f) ? '(데이터)' : ''}`;
  const p = Bun.spawn(['node', `/tmp/out-${l}/server/index.mjs`], { env: { PATH: process.env.PATH!, PORT: '3101', NODE_ENV: 'production', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: here }, stdout: 'ignore', stderr: 'ignore' }); await ok('http://localhost:3101/robots.txt');
  await fresh(); await cookieLogin(); await page.open(`${web}/today`); say(l, '정상 /today', await look()); const used = [...new Set(asked)];
  for (const f of used.filter((n) => !process.env.ONLY || data.includes(n) || /signed-in|context|useSelector/.test(n))) { await fresh(); await cookieLogin(); missing = (n) => n === f; try { await page.open(`${web}/today`); say(l, `계속 404: ${kind(f)}`, await look()); missing = () => false; await page.open(`${web}/today`); say(l, '   파일이 돌아온 뒤 다시 열면', await look(1200)); } catch (e) { say(l, kind(f), `던짐 ${e}`); } }
  if (l !== 'main') for (const f of used.filter((n) => /signed-in/.test(n))) for (const times of [1, 2, 3, 4]) { await fresh(); await cookieLogin(); let left = times; missing = (n) => n === f && left-- > 0; await page.open(`${web}/today`); say(l, `${times}번만 404: ${kind(f)}`, `${await look(3000)} 요청 ${asked.filter((n) => n === f).length}`); await page.evaluate(`[...document.querySelectorAll('a,button')].at(-1)?.click()`); say(l, '   화면의 마지막 단추를 누르면', await look(1000)); }
  // 저장소를 못 쓰는 브라우저
  const gone = l === 'main' ? used.filter((f) => !f.startsWith('index-')) : data;
  const { identifier } = await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(window,'sessionStorage',{get(){throw new DOMException('denied','SecurityError')}})` });
  for (const path of ['/today', '/']) { missing = () => false; await redis.send('FLUSHDB', []); await page.open('about:blank'); await cookieLogin(); await page.send('Network.clearBrowserCache'); docs = 0; missing = (n) => gone.includes(n); await page.open(`${web}${path}`); say(l, `저장소 거부 + 계속 404, ${path}`, await look(4000)); }
  await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  // 로그인 화면에서 미리 받기가 실패하고 계속 404
  await fresh(); missing = (n) => gone.includes(n) && l !== 'main'; await page.open(`${web}/login`); await page.type('email', A.email); await page.type('password', A.password); await Bun.sleep(500); say(l, '쓰던 글', `${await page.evaluate(`document.querySelector('input[name=email]').value.length`)}자 문서 ${docs}`); if (l === 'main') { const had = new Set(asked); missing = (n) => !had.has(n); } await page.press('로그인'); say(l, '로그인을 누름, 계속 404', await look(4000)); missing = () => false; await page.open(`${web}/today`); say(l, '   돌아온 뒤 로그인이 남아 있나', await look(1500));
  // 코드가 늦을 때 떠나기
  if (split && l !== 'main') { await fresh(); await cookieLogin(); delay = 2500; slow = (n) => data.includes(n); await page.open(`${web}/login`); say(l, '코드 2.5초 늦음: 로그인한 채 /login', await look(600)); await page.send('Network.clearBrowserCookies'); await page.evaluate(`history.pushState({},'','/signup')`); say(l, '  기다리는 사이 떠남', await look(4000)); }
  p.kill(); await p.exited;
}
await chrome.close(); process.exit(0);
