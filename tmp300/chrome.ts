import { join } from 'node:path';
import { startChrome, waitFor } from '../scripts/chrome.ts';
const repo = join(import.meta.dir, '..');
const run = (webHost: string, apiHost: string) => ({ web: `http://${webHost}:3000`, api: `http://${apiHost}:3002` });
const { web, api } = run('app.tooday.test', 'api.tooday.test');
let bff: ReturnType<typeof Bun.spawn>;
const up = async () => { bff = Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: join(repo, 'apps/bff'), env: { PATH: process.env.PATH, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3002', BFF_ALLOWED_ORIGINS: web, BFF_JWT_SECRET: undefined as never }, stdout: 'ignore', stderr: 'inherit' }); await waitFor(async () => { const r = await fetch('http://localhost:3002/ready'); if (!r.ok) throw new Error('x'); }); };
const down = async () => { bff.kill(9); await bff.exited; };
await up();
const webServer = Bun.spawn(['node', '.output/server/index.mjs'], { cwd: join(repo, 'apps/web'), env: { PATH: process.env.PATH, PORT: '3000', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3002' }, stdout: 'ignore', stderr: 'ignore' });
await waitFor(async () => { const r = await fetch('http://localhost:3000/login'); if (!r.ok) throw new Error('x'); });
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const page = await chrome.openPage();
const text = async () => (await page.read()).text.replace(/\s+/g, ' ').trim().slice(0, 130);
const path = async () => (await page.read()).path;
const until = async (t: string, ms = 8000) => { try { await waitFor(async () => { if (!(await text()).includes(t)) throw new Error('no'); }, ms); return true; } catch { return false; } };
async function fresh() {
  await page.open(`${web}/login`); await until('가입하기');
  await page.evaluate(`fetch('${api}/trpc/auth.signup', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: crypto.randomUUID() + '@tooday.app', password: crypto.randomUUID(), name: '하나' }) }).then((r) => r.status)`);
  await page.open(`${web}/today`); await until('인사이트'); await Bun.sleep(500);
}
const tabs = { 오늘: '오늘', 프로젝트: '프로젝트', 인사이트: '인사이트' } as const;
const press = (label: string) => page.press(label).catch((e) => console.log('누르지 못함', label, String(e).slice(0, 120)));
const go = (to: string) => page.evaluate(`(window.__TSR_ROUTER__.navigate({ to: '${to}' }), 0)`);
for (const [name, start, target, expected] of [
  ['프로젝트 탭', '/today', '/projects', '한 곳에서 모아보기'],
  ['설정에서 오늘로', '/settings', '/today', '할 일'],
] as const) {
  await fresh();
  if (start === '/settings') { await page.open(`${web}/settings`); await until('로그아웃'); await Bun.sleep(500); }
  await down();
  if (target === '/projects') await press('프로젝트'); else await go(target);
  await until('Something went wrong', 8000); console.log(`[${name}] 멈춘 동안 누름: ${await path()} | ${await text()}`);
  await up(); await Bun.sleep(1500); console.log(`[${name}] 살아나고 가만히: ${await path()} | ${await text()}`);
  for (const n of [1, 2]) {
    await page.evaluate('history.back()'); await Bun.sleep(1200); console.log(`[${name}] 뒤로 ${n}: ${await path()} | ${await text()}`);
    await go(target); const ok = await until(expected, 4000); console.log(`[${name}] 다시 열기 ${n}: ${ok ? '열림' : '안 열림'} ${await path()} | ${await text()}`);
  }
  await page.open(`${web}${target}`); console.log(`[${name}] 새로 고침: ${(await until(expected, 5000)) ? '열림' : '안 열림'}`);
}
await page.evaluate(`fetch('${api}/trpc/auth.logout', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: '{}' })`);
await chrome.close(); webServer.kill(); await down(); process.exit(0);
