import { test } from 'bun:test';
import { signup, V, w, waitFor, web } from './base.ts';
const send = (method: string, params: object) => w.page.send(method, params);
const enter = (type: string, extra = {}) => send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: type === 'keyUp' ? undefined : '\r', ...extra });
const imeEnter = (key: string) => send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
const compose = (text: string) => send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
const commit = (text: string) => send('Input.insertText', { text });
const repeat = async () => { for (let i = 0; i < 20; i += 1) { await enter('keyDown', { autoRepeat: true }); await Bun.sleep(30); } };
const spy = () => w.page.evaluate(`(() => { window.sent = []; window.submits = 0; window.keys = []; addEventListener('submit', () => { window.submits += 1; }, true); addEventListener('keydown', (e) => window.keys.push(e.key + (e.isComposing ? '조합' : '') + (e.repeat ? '되풀이' : '')), true); const real = window.fetch; window.fetch = (i, o) => { const n = String(i.url ?? i).split('/trpc/')[1]?.split('?')[0]; if (n) sent.push(n); return real(i, o); }; })()`);
const say = async (what: string) => { await Bun.sleep(900); console.log(`M|${V} ${what}: ${await w.page.evaluate(`JSON.stringify({ submits, sent, keys: Object.entries(Object.groupBy(keys, (k) => k)).map(([k, l]) => k + l.length).join(' '), value: document.querySelector('input')?.value, path: location.pathname, text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 60) })`)}`); };
const focus = (selector: string) => waitFor(() => w.page.evaluate(`(() => { const e = document.querySelector('${selector}'); if (!e || !Object.keys(e).some((k) => k.startsWith('__reactProps'))) throw new Error('none'); e.focus(); })()`));
const newTask = async () => { await signup(); await w.page.open(`${web}/tasks/new`); await focus('input[name="title"]'); await spy(); await compose('하나'); };
const detail = async () => {
  await signup(); await w.page.open(`${web}/tasks/new`); await focus('input[name="title"]'); await commit('하나'); await enter('keyDown'); await enter('keyUp'); await Bun.sleep(1200);
  await w.page.open(`${web}/today`);
  await waitFor(() => w.page.evaluate(`(() => { const e = [...document.querySelectorAll('button,a')].find((b) => b.innerText.includes('하나') && Object.keys(b).some((k) => k.startsWith('__reactProps'))); if (!e) throw new Error('none'); e.click(); })()`));
  await focus('input[aria-label]'); await spy(); await w.page.evaluate(`document.querySelector('input').select()`); await compose('둘째');
};
for (const [where, ready] of [['새 업무', newTask], ['업무 상세의 제목', detail]] as const) {
  for (const key of ['Process', 'Enter']) {
    test(`${where} ${key} 확정만`, async () => { await ready(); await imeEnter(key); await commit('둘째'); await enter('keyUp'); await say(`${where}, 조합을 확정한 ${key}만`); }, 60_000);
    test(`${where} ${key} 확정 뒤 Enter`, async () => { await ready(); await imeEnter(key); await commit('둘째'); await enter('keyUp'); await enter('keyDown'); await enter('keyUp'); await say(`${where}, ${key}로 확정하고 새 Enter`); }, 60_000);
    test(`${where} ${key} 확정한 채 누르고 있기`, async () => { await ready(); await imeEnter(key); await commit('둘째'); await repeat(); await enter('keyUp'); await say(`${where}, ${key}로 확정하고 떼지 않음`); }, 60_000);
  }
  test(`${where} 조합 중 13번 Enter`, async () => { await ready(); await enter('keyDown'); await enter('keyUp'); await say(`${where}, 조합 중 입력기를 거치지 않은 Enter`); }, 60_000);
}
