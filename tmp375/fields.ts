import { join } from 'node:path';
import { startChrome, waitFor } from '../scripts/chrome.ts';
const repo = join(import.meta.dir, '..');
const out = process.argv[2]!;
const web = 'http://localhost:3900', api = 'http://localhost:3901';
const stops: (() => unknown)[] = [];
async function start(command: string[], cwd: string, env: Record<string, string>, readyUrl: string) {
  const s = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH!, ...env }, stdout: 'ignore', stderr: 'inherit' });
  stops.push(() => { s.kill(); return s.exited; });
  await waitFor(async () => { if (!(await fetch(readyUrl)).ok) throw new Error(readyUrl); });
}
await start(['bun', '--no-env-file', 'src/index.ts'], join(repo, 'apps/bff'), { DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3901', BFF_ALLOWED_ORIGINS: web }, `${api}/ready`);
await start(['node', '.output/server/index.mjs'], join(repo, 'apps/web'), { PORT: '3900', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: api }, `${web}/login`);
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
stops.push(chrome.close);
const page = await chrome.openPage();
const shots: Record<string, unknown> = {};
const READ = `(() => { const f = document.querySelector('form'); return f && { html: f.outerHTML, values: [...f.querySelectorAll('input')].map((i) => [i.name, i.value, i.getAttribute('aria-invalid'), i.getAttribute('aria-describedby') && document.getElementById(i.getAttribute('aria-describedby').split(' ')[0])?.textContent]), focus: document.activeElement?.getAttribute('name') }; })()`;
async function shot(name: string) {
  let before = '';
  shots[name] = await waitFor(async () => { await Bun.sleep(400); const now = JSON.stringify(await page.evaluate(READ)); const same = now === before && now !== 'null'; before = now; if (!same) throw new Error(`${name} 아직`); return JSON.parse(now); });
  console.log('##', name, JSON.stringify((shots[name] as { values: unknown }).values), (shots[name] as { focus: unknown }).focus);
}
const leave = (name: string) => page.evaluate(`(() => { const i = document.querySelector('input[name="${name}"]'); i.focus(); i.blur(); })()`);
const label = (text: string) => waitFor(async () => { if (!(await page.evaluate(`(() => { const b = document.querySelector('[aria-label="${text}"]'); if (!b || !Object.keys(b).some((k) => k.startsWith('__reactProps'))) return false; b.click(); return true; })()`))) throw new Error(text); });
const seen = (text: string) => waitFor(async () => { if (!(await page.read()).text.includes(text)) throw new Error(`안 보임: ${text}`); });
try {
  await page.open(`${web}/login`); await seen('가입하기'); await shot('로그인 처음');
  await page.type('email', 'a'); await page.type('email', ''); await leave('email'); await shot('로그인 떠남(제출 전)');
  await page.type('email', 'nobody@tooday.app'); await page.type('password', 'wrong-password'); await page.press('로그인'); await seen('비밀번호'); await Bun.sleep(1500); await shot('로그인 거절');
  await page.type('email', ''); await page.type('password', ''); await shot('로그인 제출 뒤 지움');
  await page.type('email', `${'a'.repeat(300)}@b.co`); await page.type('password', 'a'.repeat(1025)); await shot('로그인 너무 김');
  await page.open(`${web}/signup`); await seen('가입하기'); await shot('가입 처음');
  await page.type('name', '하나'); await page.type('email', 'hana'); await page.type('password', 'short'); await leave('password'); await shot('가입 적음(제출 전)');
  await page.press('가입하기'); await shot('가입 제출');
  await page.type('name', ''); await shot('가입 이름 지움');
  await page.type('name', 'a'.repeat(51)); await page.type('email', `${'a'.repeat(300)}@b.co`); await page.type('password', 'a'.repeat(129)); await shot('가입 너무 김');
  const account = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' };
  await page.evaluate(`fetch('${api}/trpc/auth.signup', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: '${JSON.stringify(account)}' }).then((r) => { if (!r.ok) throw new Error(r.status); })`);
  await page.open(`${web}/settings`); await seen(account.email);
  await page.press('비밀번호 변경'); await shot('비밀번호 변경 처음');
  await leave('new-password'); await shot('비밀번호 변경 떠남(제출 전)');
  await page.press('변경하기'); await shot('비밀번호 변경 제출');
  await page.type('new-password', 'short'); await page.type('current-password', 'a'.repeat(1025)); await shot('비밀번호 변경 짧음·김');
  await page.open(`${web}/settings`); await seen(account.email);
  await page.press('계정 삭제'); await page.press('계속'); await shot('계정 삭제 처음');
  await page.press('영구 삭제'); await shot('계정 삭제 제출');
  await page.type('password', 'a'.repeat(1025)); await shot('계정 삭제 너무 김');
  await page.open(`${web}/projects`); await seen('인사이트');
  await label(process.env.ADD!); await shot('새 프로젝트 처음');
  await page.type('name', 'a'.repeat(51)); await page.press('만들기'); await shot('새 프로젝트 너무 김');
  await page.type('name', ''); await shot('새 프로젝트 지움');
  await Bun.write(out, JSON.stringify(shots, null, 1));
  console.log('## 오류', JSON.stringify((await page.read()).errors), '## 상태 수', Object.keys(shots).length);
} finally { for (const stop of stops.reverse()) await stop(); }
process.exit(0);
