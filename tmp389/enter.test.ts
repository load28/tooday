import { test } from 'bun:test';
import { signup, V, w, waitFor, web } from './base.ts';
const key = (type: string, extra = {}) => w.page.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: type === 'keyUp' ? undefined : '\r', ...extra });
const spy = () => w.page.evaluate(`(() => { window.sent = []; const real = window.fetch; window.fetch = (i, o) => { const name = String(i.url ?? i).split('/trpc/')[1]?.split('?')[0]; const r = real(i, o); if (name) r.then((a) => sent.push(name + ' ' + a.status), () => sent.push(name + ' 끊김')); return r; }; })()`);
const fill = async (name: string, text: string) => { await waitFor(() => w.page.evaluate(`(() => { const e = document.querySelector('input[name="${name}"]'); if (!e || !Object.keys(e).some((k) => k.startsWith('__reactProps'))) throw new Error('none'); e.focus(); })()`)); await w.page.send('Input.insertText', { text }); };
const click = (label: string) => waitFor(() => w.page.evaluate(`(() => { const e = [...document.querySelectorAll('button')].filter((b) => b.innerText.trim() === '${label}' || b.innerText.includes('${label}') || b.ariaLabel === '${label}').at(-1); if (!e || !Object.keys(e).some((k) => k.startsWith('__reactProps'))) throw new Error('none'); e.click(); })()`));
const block = (urls: string[]) => w.page.send('Network.setBlockedURLs', { urls });
async function hold(ms: number) {
  await key('keyDown'); await Bun.sleep(500); const t0 = performance.now();
  while (performance.now() - t0 < ms) { await key('keyDown', { autoRepeat: true }); await Bun.sleep(30); }
  await key('keyUp'); await Bun.sleep(1200);
  return w.page.evaluate(`(() => { const by = {}; for (const s of sent) by[s] = (by[s] ?? 0) + 1; return JSON.stringify(by) + ' 화면: ' + location.pathname + ' ' + document.body.innerText.replace(/\\s+/g, ' ').slice(-90); })()`);
}
const say = async (what: string, ms: number) => console.log(`M|${V} ${what}, Enter ${500 + ms}ms: ${await hold(ms)}`);
for (const ms of [0, 1500]) {
  test(`비밀번호 변경 ${ms}`, async () => {
    await signup(); await w.page.open(`${web}/settings`); await click('비밀번호 변경'); await Bun.sleep(600);
    await fill('current-password', 'wrong-password-1'); await fill('new-password', crypto.randomUUID()); await spy(); await say('틀린 비밀번호로 비밀번호 변경', ms);
  }, 60_000);
  test(`계정 삭제 ${ms}`, async () => {
    await signup(); await w.page.open(`${web}/settings`); await click('계정 삭제'); await Bun.sleep(600); await click('계속'); await Bun.sleep(300);
    await fill('password', 'wrong-password-1'); await spy(); await say('틀린 비밀번호로 계정 삭제', ms);
  }, 60_000);
  for (const [what, pattern] of [['망이 끊긴 채', ['*trpc/project*', '*trpc/task.create*']], ['정상', []]] as const) {
    test(`새 프로젝트 ${what} ${ms}`, async () => {
      await signup(); await w.page.open(`${web}/projects`); await click('프로젝트 추가'); await Bun.sleep(600); await fill('name', '하나'); await spy(); await block([...pattern]);
      try { await say(`${what} 새 프로젝트`, ms); } finally { await block([]); }
    }, 60_000);
    test(`새 업무 ${what} ${ms}`, async () => {
      await signup(); await w.page.open(`${web}/tasks/new`); await fill('title', '하나'); await spy(); await block([...pattern]);
      try { await say(`${what} 새 업무`, ms); } finally { await block([]); }
    }, 60_000);
  }
}
test('업무 상세 제목', async () => {
  await signup(); await w.page.open(`${web}/tasks/new`); await fill('title', '하나'); await key('keyDown'); await key('keyUp'); await Bun.sleep(1000);
  await click('하나').catch(() => w.page.evaluate(`document.querySelector('a[href*="/tasks/"]')?.click()`)); await Bun.sleep(800);
  await fill('title', '둘').catch(() => w.page.evaluate(`document.querySelector('input')?.focus()`)); await w.page.send('Input.insertText', { text: '둘' }); await spy(); await say('업무 상세의 제목 고치기', 1000);
}, 60_000);
