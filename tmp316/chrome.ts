import { join } from 'node:path';
import { startChrome, waitFor } from '../scripts/chrome.ts';
const repo = join(import.meta.dir, '..');
const web = 'http://app.tooday.test:3000', api = 'http://api.tooday.test:3002';
const P = { mode: 'up' as 'up' | '503' | 'cut' | 'stall', log: [] as string[] };
const name = (u: URL) => u.pathname.replace('/trpc/', '') + (u.searchParams.get('input')?.includes('"kind"') ? `(${/"kind":"(\w+)"/.exec(u.searchParams.get('input') ?? '')?.[1]})` : '');
Bun.serve({ port: 3002, idleTimeout: 255, async fetch(req) {
  const u = new URL(req.url); const cors = { 'access-control-allow-origin': web, 'access-control-allow-credentials': 'true' };
  if (req.method !== 'OPTIONS') { P.log.push(name(u)); if (P.mode === '503') return new Response('{}', { status: 503, headers: cors }); if (P.mode === 'cut') return new Response(null, { status: 502 }); }
  try { const r = await fetch(`http://localhost:3012${u.pathname}${u.search}`, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : await req.arrayBuffer(), redirect: 'manual', signal: req.signal, decompress: false } as RequestInit); return new Response(r.body, { status: r.status, headers: r.headers }); } catch { return new Response(null, { status: 502, headers: cors }); }
} });
const bff = Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: join(repo, 'apps/bff'), env: { PATH: process.env.PATH, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3012', BFF_ALLOWED_ORIGINS: web }, stdout: 'ignore', stderr: 'inherit' });
await waitFor(async () => { const r = await fetch('http://localhost:3012/ready'); if (!r.ok) throw new Error('x'); });
const webServer = Bun.spawn(['node', '.output/server/index.mjs'], { cwd: join(repo, 'apps/web'), env: { PATH: process.env.PATH, PORT: '3000', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3002' }, stdout: 'ignore', stderr: 'ignore' });
await waitFor(async () => { const r = await fetch('http://localhost:3000/login'); if (!r.ok) throw new Error('x'); });
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const redis = new Bun.RedisClient(process.env.REDIS_TEST_URL!); await redis.send('FLUSHALL', []);
const page = await chrome.openPage();
const text = async () => (await page.read()).text.replace(/\s+/g, ' ').trim().slice(0, 90);
const until = async (t: string, ms = 8000) => { try { await waitFor(async () => { if (!(await text()).includes(t)) throw new Error('no'); }, ms); return '열림'; } catch { return `안 열림(${await text()})`; } };
const call = (proc: string, body: object) => page.evaluate(`fetch('${api}/trpc/${proc}', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(body)}) }).then((r) => r.status)`);
const go = (to: string) => page.evaluate(`(window.__TSR_ROUTER__.navigate({ to: '${to}' }), 0)`);
const take = () => { const c = new Map<string, number>(); for (const x of P.log.splice(0)) c.set(x, (c.get(x) ?? 0) + 1); return `${[...c.values()].reduce((a, b) => a + b, 0)} [${[...c].map(([k, n]) => `${k}×${n}`).join(' ')}]`; };
const focus = () => page.evaluate(`(document.dispatchEvent(new Event('visibilitychange', { bubbles: true })), window.dispatchEvent(new Event('visibilitychange')), 0)`);
const user = () => ({ email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' });
async function fresh() { await redis.send('FLUSHALL', []); await page.open(`${web}/login`); await until('가입하기'); await call('auth.signup', user()); await page.open(`${web}/settings`); await until('로그아웃'); await Bun.sleep(700); }
const PROJ = '한 곳에서 모아보기';
for (const mode of ['503', 'cut'] as const) for (const back of [false, true]) {
  await fresh(); P.mode = mode; take(); const opens: string[] = [];
  for (let i = 0; i < 4; i++) { await go('/projects'); await until('Something went wrong', 6000); await Bun.sleep(400); opens.push(take()); await page.evaluate('history.back()'); await Bun.sleep(900); take(); }
  console.log(`[${mode}] 장애 중 프로젝트 화면을 네 번 열 때 요청: ${opens.join(' / ')}`);
  await go('/projects'); await until('Something went wrong', 6000); P.mode = 'up'; take(); await Bun.sleep(8000); console.log(`[${mode}] 살아나고 8초 가만히(오류 화면): 요청 ${take()} | ${await text()}`);
  if (back) await focus(); await Bun.sleep(2500); console.log(`[${mode}] ${back ? '창으로 돌아옴' : '그대로'}: 요청 ${take()} | ${await text()}`);
  await page.evaluate('history.back()'); await Bun.sleep(1200); take(); await go('/projects'); console.log(`[${mode}] 다시 열기: ${await until(PROJ, 5000)}`); await Bun.sleep(1000); console.log(`[${mode}]   요청 ${take()}`);
  await page.open(`${web}/projects`); const again = await until(PROJ, 6000); await Bun.sleep(1500); console.log(`[${mode}] 새로 고침: ${again}, 요청 ${take()}`);
}
await fresh(); P.mode = '503'; await go('/projects'); await until('Something went wrong', 6000); await page.evaluate('history.back()'); await Bun.sleep(900); P.mode = 'up';
await redis.send('FLUSHALL', []); console.log('다른 계정으로 바뀜:', await call('auth.logout', {}), await call('auth.signup', user()), await call('task.createProject', { id: crypto.randomUUID(), name: '뒷사람 프로젝트', color: 'blue' })); take();
await go('/projects'); await Bun.sleep(5000); console.log(`[409] 다시 열기 5초 뒤: ${(await page.read()).path} | ${await text()} | 요청 ${take()}`);
await go('/projects'); console.log(`[409] 새 계정으로 프로젝트: ${await until('뒷사람 프로젝트', 5000)} | 요청 ${take()}`);
await chrome.close(); webServer.kill(); bff.kill(); process.exit(0);
