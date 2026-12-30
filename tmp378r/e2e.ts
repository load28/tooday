import { join } from 'node:path';
import { RedisClient } from 'bun';
const redis = new RedisClient(process.env.REDIS_TEST_URL);
import { startChrome, waitFor } from './chrome.ts';
const repo = join(import.meta.dir, '..'); const [, , label, part] = process.argv;
const WEB = 4310, BFF = 4311; const web = `http://localhost:${WEB}`, api = `http://localhost:${BFF}`;
const kids: { kill(): void }[] = [];
const spawn = (command: string[], cwd: string, env: Record<string, string>) => kids.push(Bun.spawn(command, { cwd: join(repo, cwd), env: { PATH: process.env.PATH, ...env } as never, stdout: 'ignore', stderr: 'ignore' }));
spawn(['bun', '--no-env-file', 'src/index.ts'], 'apps/bff', { DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: `${BFF}`, BFF_ALLOWED_ORIGINS: web });
spawn(['node', '.output/server/index.mjs'], 'apps/web', { PORT: `${WEB}`, BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: api });
for (const u of [`${api}/ready`, `${web}/login`]) await waitFor(async () => { if (!(await fetch(u)).ok) throw new Error(u); }, 60_000);
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const page = await chrome.openPage(); const ev = <T,>(e: string) => page.evaluate(e) as Promise<T>;
const call = (p: string, input: object) => ev<string>(`fetch('${api}/trpc/${p}', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(input))} }).then(async (r) => r.status + (r.ok ? '' : await r.text()))`);
const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const HOLD = `(() => { if (window.held) return; const real = window.fetch.bind(window); window.held = []; window.sent = 0;
  window.fetch = async (input, init) => { const url = String(input?.url ?? input); if (!url.includes('/trpc/task.update')) return real(input, init);
    const id = JSON.parse(init.body).id; window.sent++; const how = await new Promise((r) => window.held.push({ id, r }));
    if (how === 'fail') return new Response('upstream', { status: 503 }); if (how === 'cut') throw new TypeError('Failed to fetch'); return real(input, init); }; })()`;
const settle = (id: string, how: string) => waitFor(() => ev(`{ const i = held.findIndex((h) => h.id === '${id}'); if (i < 0) throw new Error('보낸 것 없음 ${id}'); held.splice(i, 1)[0].r('${how}'); }`), 5000);
const mouse = async (expr: string, clicks = 1) => {
  const p = await waitFor(() => ev<{ x: number; y: number }>(`(() => { const e = ${expr}; if (!e || !Object.keys(e).some((k) => k.startsWith('__reactProps'))) throw new Error('단추 없음'); e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`));
  for (let c = 1; c <= clicks; c++) for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: c });
};
let ids: Record<string, string> = {}; let titles: Record<string, string> = {}; let run = 0;
async function account(date: string) {
  await redis.send('FLUSHALL', []);
  await page.open(`${web}/login`); run++;
  const s = await call('auth.signup', { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' }); if (s !== '200') throw new Error(s);
  ids = {}; titles = {};
  for (const [i, k] of ['A', 'B', 'C'].entries()) { ids[k] = crypto.randomUUID(); titles[k] = `업무${k}`; const c = await call('task.create', { id: ids[k], title: titles[k], date, startAt: `1${i}:00`, durationMin: 30 }); if (c !== '200') throw new Error(c); }
}
const errors = async () => (await page.read()).errors;
const alerts = `[...document.querySelectorAll('[role=alert]')].filter((e) => e.innerText.includes('문제가 발생')).length`;
const todayState = () => ev<string>(`[...document.querySelectorAll('button[aria-label="완료 토글"]')].map((b) => b.getAttribute('aria-pressed') === 'true' ? '됨' : '안').join('') + ' 알림' + ${alerts}`);
const box = (k: string) => `document.querySelectorAll('button[aria-label="완료 토글"]')[${'ABC'.indexOf(k)}]`;
async function today(steps: string[]) {
  await account(day(0)); await page.open(`${web}/today`); await waitFor(async () => { if (!(await ev<string>('document.body.innerText')).includes('업무C')) throw new Error('목록 없음'); });
  await waitFor(() => ev(`{ if (!Object.keys(${box('A')}).some((k) => k.startsWith('__reactProps'))) throw new Error('아직'); }`));
  await ev(HOLD); const seen: string[] = [];
  for (const s of steps) {
    const [what, k] = s.split(' ') as [string, string];
    if (what === 'press') await mouse(box(k)); else if (what === 'double') await mouse(box(k), 2);
    else if (what === 'go') { await page.press(k); } else await settle(ids[k]!, what);
    await Bun.sleep(250); seen.push(await todayState());
  }
  console.log(`## ${label} 오늘 [${steps.join(', ')}] => ${seen.at(-1)} | 걸음마다 ${seen.join(' / ')} | 남은 저장 ${await ev('held.length')} | 오류 ${JSON.stringify(await errors())}`);
}
const safe = async (name: string, f: () => Promise<void>) => { try { await f(); } catch (e) { console.log(`## ${label} 실패 ${name}: ${String(e).slice(0, 200)}`); } };
const seqs = [['press A', 'fail A'], ['press A', 'press B', 'fail A', 'pass B'], ['press A', 'press B', 'pass B', 'fail A'], ['press A', 'press B', 'press C', 'fail B', 'pass A', 'pass C'], ['press A', 'press B', 'press C', 'pass C', 'cut A', 'pass B'],
  ['press A', 'press A', 'fail A', 'pass A'], ['press A', 'press A', 'pass A', 'fail A'], ['press A', 'press A', 'press A', 'fail A', 'fail A', 'pass A'], ['press A', 'press A', 'press B', 'pass B', 'fail A', 'fail A'], ['press A', 'fail A', 'press A', 'pass A'], ['press A', 'fail A', 'press B', 'pass B'], ['double A', 'fail A', 'pass A'],
  ['press A', 'go 프로젝트', 'fail A', 'go 오늘']];
if (part !== 'insights') for (const s of seqs.slice(5)) await safe(s.join(), () => today(s));

const rowBtn = (k: string, which: string) => `[...document.querySelectorAll('li')].find((li) => li.innerText.includes('업무${k}'))?.querySelectorAll('button')[${which === '오늘로' ? 1 : 2}]`;
const insState = () => ev<string>(`['A','B','C'].map((k) => { const li = [...document.querySelectorAll('li')].find((x) => x.innerText.includes('업무' + k)); return li ? [...li.querySelectorAll('button')].slice(1).map((b) => b.disabled ? '잠' : '열').join('') : '없음'; }).join() + ' 알림' + ${alerts} + ' 보냄' + sent`);
async function insights(steps: string[]) {
  await account(day(-3)); await page.open(`${web}/insights`); await waitFor(async () => { if (!(await ev<string>('document.body.innerText')).includes('업무C')) throw new Error('목록 없음'); });
  await waitFor(() => ev(`{ if (!Object.keys(${rowBtn('A', '오늘로')}).some((k) => k.startsWith('__reactProps'))) throw new Error('아직'); }`)); await ev(HOLD); const seen: string[] = [];
  for (const s of steps) {
    const [what, k, w = ''] = s.split(' ') as [string, string, string];
    if (what === 'press') await mouse(rowBtn(k, w)); else if (what === 'double') await mouse(rowBtn(k, w), 2); else if (what === 'wait') { await Bun.sleep(Number(k)); seen.push(await insState()); continue; } else await settle(ids[k]!, what);
    await Bun.sleep(400); seen.push(await insState());
  }
  console.log(`## ${label} 인사이트 [${steps.join(', ')}] => ${seen.join(' / ')} | 오류 ${JSON.stringify(await errors())}`);
}
if (part !== 'today') for (const s of [['press A 완료', 'press B 오늘로', 'fail A', 'pass B', 'wait 2300', 'wait 1500'], ['press A 오늘로', 'press A 완료', 'fail A', 'press A 완료', 'pass A'], ['double A 완료', 'fail A'], ['press A 완료', 'press B 완료', 'fail A', 'wait 2500', 'fail B', 'wait 1500'], ['press A 완료', 'press B 완료', 'press C 오늘로', 'fail C', 'press C 완료', 'pass A', 'pass B', 'fail C']]) await safe(s.join(), () => insights(s));
for (const k of kids) k.kill(); await chrome.close(); process.exit(0);
