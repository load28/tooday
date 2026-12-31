import { test } from 'bun:test';
import { signup, V, w, waitFor, web } from './base.ts';
const key = (type: string, extra = {}) => w.page.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: type === 'keyUp' ? undefined : '\r', ...extra });
const spy = () => w.page.evaluate(`(() => { window.sent = []; const real = window.fetch; window.fetch = async (i, o) => { const name = String(i.url ?? i).split('/trpc/')[1]?.split('?')[0]; const r = await real(i, o); if (name) sent.push(name + ' ' + r.status); return r; }; })()`);
const fill = async (name: string, text: string) => { await waitFor(() => w.page.evaluate(`(() => { const e = document.querySelector('input[name="${name}"]'); if (!e || !Object.keys(e).some((k) => k.startsWith('__reactProps'))) throw new Error('none'); e.focus(); })()`)); await w.page.send('Input.insertText', { text }); };
async function hold(ms: number) {
  await key('keyDown'); await Bun.sleep(500); const t0 = performance.now();
  while (performance.now() - t0 < ms) { await key('keyDown', { autoRepeat: true }); await Bun.sleep(30); }
  await key('keyUp'); await Bun.sleep(1500);
  return w.page.evaluate(`(() => { const by = {}; for (const s of sent) by[s] = (by[s] ?? 0) + 1; return JSON.stringify(by) + ' 화면: ' + document.body.innerText.replace(/\\s+/g, ' ').slice(-110); })()`);
}
for (const ms of [0, 500, 1500, 4000]) test(`로그인 ${ms}`, async () => {
  const { email } = await signup();
  await w.page.evaluate(`fetch('http://api.tooday.test:4102/trpc/auth.logout',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:'{}'}).then((r)=>r.status)`);
  await w.page.open(`${web}/login`); await fill('email', email); await fill('password', 'wrong-password-1'); await spy();
  console.log(`M|${V} 틀린 비밀번호로 로그인, Enter ${500 + ms}ms: ${await hold(ms)}`);
}, 60_000);
for (const ms of [0, 1500]) test(`비밀번호 변경 ${ms}`, async () => {
  await signup(); await w.page.open(`${web}/settings`);
  await waitFor(() => w.page.evaluate(`(() => { const e = [...document.querySelectorAll('button')].find((b) => b.innerText.includes('비밀번호 변경')); if (!e || !Object.keys(e).some((k) => k.startsWith('__reactProps'))) throw new Error('none'); e.click(); })()`));
  await Bun.sleep(700); await fill('current-password', 'wrong-password-1'); await fill('new-password', crypto.randomUUID()); await spy();
  console.log(`M|${V} 틀린 비밀번호로 비밀번호 변경, Enter ${500 + ms}ms: ${await hold(ms)}`);
}, 60_000);
