import { join } from 'node:path';
import { startChrome, waitFor } from './chrome.ts';
const repo = join(import.meta.dir, '..'); const out = process.argv[2]!;
const web = 'http://localhost:3900', api = 'http://localhost:3901'; const stops: (() => unknown)[] = [];
async function start(command: string[], cwd: string, env: Record<string, string>, readyUrl: string) {
  const s = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH!, ...env }, stdout: 'ignore', stderr: 'inherit' });
  stops.push(() => { s.kill(); return s.exited; });
  await waitFor(async () => { if (!(await fetch(readyUrl)).ok) throw new Error(readyUrl); });
}
await start(['bun', '--no-env-file', 'src/index.ts'], join(repo, 'apps/bff'), { DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3901', BFF_ALLOWED_ORIGINS: web }, `${api}/ready`);
await start(['node', '.output/server/index.mjs'], join(repo, 'apps/web'), { PORT: '3900', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: api }, `${web}/login`);
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' }); stops.push(chrome.close);
const page = await chrome.openPage(); const { send, evaluate } = page;
await send('Accessibility.enable');
const shots: Record<string, any> = {};
const ready = (name: string) => waitFor(async () => { if (!(await evaluate(`(() => { const i = document.querySelector('input[name="${name}"]'); return !!i && Object.keys(i).some((k) => k.startsWith('__reactProps')); })()`))) throw new Error(name); });
const mark = () => evaluate(`(() => { window.nodes = [...document.querySelectorAll('form input')]; window.log = []; for (const t of ['focusin','focusout','beforeinput','input','change','compositionstart','compositionupdate','compositionend']) document.addEventListener(t, (e) => { if (e.target.name) window.log.push([t, e.target.name, e.target.value.length > 40 ? e.target.value.length : e.target.value, e.target.selectionStart]); }, true); return window.nodes.length; })()`);
const key = async (k: string, code: number, modifiers = 0) => { for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: code, modifiers }); await Bun.sleep(30); };
const text = async (s: string) => { for (const c of s) { await send('Input.dispatchKeyEvent', { type: 'char', text: c }); await Bun.sleep(15); } };
const focus = (name: string) => evaluate(`document.querySelector('input[name="${name}"]').focus()`);
const clear = async (name: string) => { await focus(name); await evaluate(`document.querySelector('input[name="${name}"]').select()`); await key('Backspace', 8); };
const READ = `(() => { const c = document.body.cloneNode(true); c.querySelectorAll('script,style,link').forEach((s) => s.remove()); return { html: c.innerHTML, same: [...document.querySelectorAll('form input')].every((i, n) => i === window.nodes?.[n]), inputs: [...document.querySelectorAll('form input')].map((i) => [i.name, i.value.length > 40 ? i.value.length : i.value, i.selectionStart, i.getAttribute('aria-invalid'), i.getAttribute('aria-describedby')?.split(' ').map((d) => document.getElementById(d)?.textContent)]), focus: document.activeElement?.getAttribute('name') ?? document.activeElement?.tagName, log: window.log }; })()`;
async function ax() {
  const { nodes } = (await send('Accessibility.getFullAXTree')) as any;
  return nodes.filter((n: any) => !n.ignored).map((n: any) => [n.role?.value, n.name?.value, n.description?.value, n.value?.value, (n.properties ?? []).filter((p: any) => ['invalid', 'required', 'focused', 'editable'].includes(p.name)).map((p: any) => [p.name, p.value.value])]);
}
async function shot(name: string) {
  let before = '';
  shots[name] = await waitFor(async () => { await Bun.sleep(350); const now = JSON.stringify([await evaluate(READ), await ax()]); const same = now === before; before = now; if (!same) throw new Error(name); return JSON.parse(now); });
  const [r, a] = shots[name]; console.log('##', name, JSON.stringify(r.inputs), 'same', r.same, 'focus', r.focus, 'log', r.log?.length, 'ax', a.length);
}
const uniq = 'review375@tooday.app', pw = 'Zq7!correct-horse-93';
try {
  await fetch(`${api}/trpc/auth.signup`, { method: 'POST', headers: { 'content-type': 'application/json', origin: web }, body: JSON.stringify({ email: uniq, password: pw, name: '하나' }) }).then(async (r) => console.log('## 계정', r.status));
  await page.open(`${web}/login`); await ready('email'); await mark();
  await focus('email'); await text('hana.kim'); for (let i = 0; i < 4; i++) await key('ArrowLeft', 37); await text('XY'); await shot('login 가운데 끼워 쓰기');
  await key('Tab', 9); await text('secret'); await key('Tab', 9, 8); await shot('login Tab과 되돌아가기');
  await clear('email'); await key('Enter', 13); await text(''); await send('Input.dispatchKeyEvent', { type: 'char', text: '\r' }); await shot('login Enter 제출, 이메일 빔');
  await focus('email'); await text(uniq); await shot('login 고치면 문구 사라짐');
  await focus('password'); await send('Input.dispatchKeyEvent', { type: 'char', text: '\r' }); await Bun.sleep(1500); await shot('login 서버 거절');
  await focus('password'); await text('x'); await shot('login 거절 뒤 비밀번호 고침');
  await page.open(`${web}/signup`); await ready('name'); await mark();
  await focus('name'); for (const c of ['ㅎ', '하', '한']) { await send('Input.imeSetComposition', { text: c, selectionStart: 1, selectionEnd: 1 }); await Bun.sleep(40); }
  await send('Input.insertText', { text: '한' }); await text('a'.repeat(60)); await shot('signup 한글 조합과 길이 상한');
  await focus('email'); await text(uniq); await focus('password'); await text('password123'); await page.press('가입하기'); await Bun.sleep(1500); await shot('signup 서버 답 1(흔한 비밀번호 또는 가입된 이메일)');
  await clear('password'); await text(pw); await page.press('가입하기'); await Bun.sleep(1500); await shot('signup 서버 답 2(가입된 이메일)');
  await clear('name'); await shot('signup 이름 지움');
  await page.open(`${web}/login`); await ready('email'); await focus('email'); await text(uniq); await focus('password'); await text(pw); await page.press('로그인');
  await waitFor(async () => { if ((await page.read()).path !== '/today') throw new Error('today'); });
  await page.open(`${web}/settings`); await page.press('비밀번호 변경'); await ready('new-password'); await mark();
  await focus('current-password'); await text('abc'); await key('Tab', 9); await text('de'); await key('ArrowLeft', 37); await text('Z'); await shot('비밀번호 변경 적음');
  await clear('current-password'); await page.press('변경하기'); await shot('비밀번호 변경 제출');
  await page.open(`${web}/settings`); await page.press('계정 삭제'); await page.press('계속'); await ready('password'); await mark();
  await page.press('영구 삭제'); await focus('password'); await text('no'); await key('Tab', 9); await shot('계정 삭제 적고 떠남');
  await page.press('영구 삭제'); await Bun.sleep(1500); await shot('계정 삭제 틀린 비밀번호');
  await page.open(`${web}/projects`); await waitFor(async () => { if (!(await evaluate(`(() => { const b = document.querySelector('[aria-label="${process.env.ADD}"]'); if (!b || !Object.keys(b).some((k) => k.startsWith('__reactProps'))) return false; b.click(); return true; })()`))) throw new Error('add'); });
  await ready('name'); await mark(); await text('ab'); await key('ArrowLeft', 37); await text('가'); await shot('새 프로젝트 적음'); await clear('name'); await shot('새 프로젝트 지움');
  await Bun.write(out, JSON.stringify(shots, null, 1)); console.log('## 오류', JSON.stringify((await page.read()).errors), Object.keys(shots).length);
} finally { for (const stop of stops.reverse()) await stop(); }
process.exit(0);
