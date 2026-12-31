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

const block = (urls: string[]) => send('Network.setBlockedURLs', { urls });
const refused = async (run: () => Promise<unknown>) => { await block(['*trpc/task.create*']); try { await run(); } finally { await block([]); } };
for (const [what, first] of [['새 Enter', () => enter('keyDown')], ['되풀이 하나', () => enter('keyDown', { autoRepeat: true })]] as const) {
  test(`확정 뒤 ${what}만`, async () => { await newTask(); await imeEnter('Process'); await commit('둘째'); await first(); await enter('keyUp'); await say(`새 업무, 확정 바로 뒤 ${what}만`); }, 60_000);
}
test('거절 확정 누르고 있기', async () => { await newTask(); await refused(async () => { await imeEnter('Process'); await commit('둘째'); for (let i = 0; i < 4; i += 1) await repeat(); await enter('keyUp'); await say('망이 끊긴 새 업무, 확정하고 2.4초 떼지 않음'); }); }, 60_000);
test('다른 칸을 눌러 조합을 끝냄', async () => {
  await newTask(); await w.page.evaluate(`(() => { window.ended = 0; addEventListener('compositionend', () => { window.ended += 1; }, true); })()`);
  const at = async (selector: string) => JSON.parse(await w.page.evaluate(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 }); })()`));
  const click = async (p: { x: number; y: number }) => { for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: 1 }); };
  const input = await at('input[name="title"]');
  await click({ x: 195, y: 500 });
  console.log(`M|${V} 바깥을 누른 뒤: compositionend ${await w.page.evaluate('window.ended')}번, 포커스 ${await w.page.evaluate('document.activeElement.tagName')}, 값 ${await w.page.evaluate(`document.querySelector('input').value`)}`);
  await click(input);
  console.log(`M|${V} 다시 칸을 누른 뒤 포커스 ${await w.page.evaluate('document.activeElement.name')}`);
  await refused(async () => { await enter('keyDown'); for (let i = 0; i < 4; i += 1) await repeat(); await enter('keyUp'); await say('망이 끊긴 새 업무, 바깥을 눌러 조합을 끝내고 Enter 2.4초'); });
}, 60_000);
