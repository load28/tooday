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
for (const [name, first] of [['프로젝트 탭', '프로젝트'], ['새 업무(+)', '+']] as const) {
  await fresh(); await down();
  if (first === '+') await page.evaluate(`document.querySelector('button[aria-label="태스크 추가"], button[aria-label*="추가"]').click()`).catch((e) => console.log(String(e).slice(0, 100)));
  else await press(tabs[first]);
  await Bun.sleep(4000); console.log(`[${name}] 멈춘 동안: ${await path()} | ${await text()}`);
  await up(); await Bun.sleep(4000); console.log(`[${name}] 살아나고 4초 가만히: ${await path()} | ${await text()}`);
  if (first === '+') { await page.evaluate('history.back()'); } else await press('프로젝트');
  await Bun.sleep(3000); console.log(`[${name}] ${first === '+' ? '뒤로' : '같은 탭 다시 누름'}: ${await path()} | ${await text()}`);
  await press('오늘'); await Bun.sleep(2000); console.log(`[${name}] 오늘 탭: ${await path()} | ${await text()}`);
  await press('프로젝트'); await Bun.sleep(3000); console.log(`[${name}] 다시 프로젝트 탭: ${await path()} | ${await text()}`);
}
await fresh(); await page.evaluate(`fetch('${api}/trpc/auth.logout', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: '{}' })`);
await chrome.close(); webServer.kill(); await down(); process.exit(0);
