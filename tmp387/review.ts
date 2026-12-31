import { net, openToday, other, page, press, row, say, setup, sql, tap, teardown, waitFor, web, world } from './world.ts';
const ev = (code: string) => page.evaluate(`(async () => { const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const row = () => { const e = [...document.querySelectorAll('button')].find((b) => b.innerText.trim().startsWith('시간')); if (!e) throw new Error('no row'); return e; };
  const btn = (x) => { const e = [...document.querySelectorAll('[role=dialog] button')].find((b) => b.innerText.trim() === x); if (!e) throw new Error('no ' + x); return e; };
  const dialog = () => !!document.querySelector('[role=dialog]');
  const time = () => document.querySelector('[role=dialog] input[type=time]');
  const setTime = (v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(time(), v); time().dispatchEvent(new Event('input', { bubbles: true })); };
  const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  const state = () => dialog() ? time().value + '/' + [...document.querySelectorAll('[role=dialog] button')].filter((b) => b.dataset.state === 'on').map((b) => b.innerText.trim()).join() + (btn('변경 적용').disabled ? '/잠김' : '') : '닫힘';
  const reqs = () => performance.getEntriesByType('resource').filter((r) => r.name.includes('task.update')).length;
  ${code} })()`) as Promise<any>;
async function scene(name: string, run: () => Promise<void>) { net.dropChanges = false; try { await run(); } catch (e) { say(`${name} 실패 ${e} ${JSON.stringify((await page.read()).text.slice(0, 200))}`); } }
const detail = async () => { const w = await world(); const edit = await other(w.account); await openToday(); await tap('업무1번', 800); return { ...w, edit, id: w.ids[1] ?? '' }; };
await setup();
await scene('다시 열기', async () => {
  const { id } = await detail();
  for (const enter of [600, 40]) for (const gap of [-1, 0, 16, 50, 100, 200, 400]) {
    const r = await ev(`row().click(); await sleep(${enter}); btn('2시간').click(); await sleep(30); const before = state(); esc(); ${gap < 0 ? '' : `await sleep(${gap});`} const mid = dialog(); row().click(); await sleep(700); const after = state(); esc(); await sleep(400); return [before, mid ? '아직 붙음' : '떨어짐', after, state()].join(' → ');`);
    say(`열고 ${enter}ms 뒤 2시간, Esc, ${gap < 0 ? '같은 틱' : gap + 'ms 뒤'} 다시 엶: ${r}`);
  }
  say(`DB ${await row(id)}, 요청 ${await ev('return reqs()')}`);
});
await scene('되돌리기와 비우기', async () => {
  const { id } = await detail();
  say(`바꿨다 되돌리고 적용: ${await ev(`row().click(); await sleep(400); setTime('10:15'); btn('1시간').click(); await sleep(50); const a = state(); setTime('09:00'); btn('30분').click(); await sleep(50); const b = state(); btn('변경 적용').click(); await sleep(700); return [a, b, state(), '요청 ' + reqs()].join(' → ')`)}`);
  say(`그대로 적용: ${await ev(`row().click(); await sleep(400); btn('변경 적용').click(); await sleep(700); return [state(), '요청 ' + reqs()].join(' → ')`)}`);
  say(`비우고 길이 고름: ${await ev(`row().click(); await sleep(400); setTime(''); await sleep(50); const a = state(); btn('1시간').click(); await sleep(50); const b = state(); btn('변경 적용').click(); await sleep(300); const c = state() + ' 요청 ' + reqs(); setTime('10:15'); await sleep(50); const d = state(); btn('변경 적용').click(); await sleep(900); return [a, b, c, d, state(), '요청 ' + reqs()].join(' → ')`)} DB ${await row(id)}`);
  say(`적용 두 번 누름: ${await ev(`performance.clearResourceTimings(); row().click(); await sleep(400); setTime('12:00'); await sleep(50); const b = btn('변경 적용'); b.click(); b.click(); await sleep(900); return [state(), '요청 ' + reqs()].join(' → ')`)} DB ${await row(id)}`);
});
await scene('열어 둔 사이', async () => {
  const { id, edit } = await detail();
  await ev(`row().click(); await sleep(400); btn('1시간').click(); await sleep(50);`);
  await edit('task.update', { id, patch: { startAt: '08:00' } }); await Bun.sleep(800); const a = await ev('return state()');
  await edit('task.update', { id, patch: { durationMin: 90 } }); await Bun.sleep(800); const b = await ev('return state()');
  await press('변경 적용'); await Bun.sleep(1000); say(`1시간을 고른 사이 남이 시각 08:00: ${a}, 이어서 남이 길이 90분: ${b}, 적용: DB ${await row(id)}`);
  await ev(`performance.clearResourceTimings(); row().click(); await sleep(400); btn('45분').click(); await sleep(50);`);
  await edit('task.update', { id, patch: { durationMin: 45 } }); await Bun.sleep(800);
  say(`45분을 고른 사이 남도 45분: ${await ev(`const a = state(); btn('변경 적용').click(); await sleep(700); return [a, state(), '요청 ' + reqs()].join(' → ')`)} DB ${await row(id)}`);
  await ev(`performance.clearResourceTimings(); row().click(); await sleep(400); setTime('10:00'); await sleep(30); setTime('08:00'); await sleep(50);`);
  await edit('task.update', { id, patch: { startAt: '07:00' } }); await Bun.sleep(800);
  say(`08:00을 고쳤다가 08:00으로 되돌린 사이 남이 07:00: ${await ev(`const a = state(); btn('변경 적용').click(); await sleep(900); return [a, state(), '요청 ' + reqs()].join(' → ')`)} DB ${await row(id)}`);
  await ev(`row().click(); await sleep(400); setTime(''); await sleep(50);`);
  await edit('task.update', { id, patch: { startAt: '06:00', durationMin: 120 } }); await Bun.sleep(800);
  say(`시각을 비운 사이 남이 06:00, 2시간: ${await ev(`const a = state(); esc(); await sleep(400); row().click(); await sleep(400); return a + ' → 닫고 다시 엶 ' + state()`)}`);
});
await scene('새 업무', async () => {
  const { account } = await world();
  const cases: [string, string][] = [
    ['시트를 안 엶', ''],
    ['그대로 적용', `row().click(); await sleep(400); btn('변경 적용').click(); await sleep(400);`],
    ['시각만', `row().click(); await sleep(400); setTime('11:00'); await sleep(50); btn('변경 적용').click(); await sleep(400);`],
    ['길이만', `row().click(); await sleep(400); btn('2시간').click(); await sleep(50); btn('변경 적용').click(); await sleep(400);`],
    ['시각 다음 길이를 따로', `row().click(); await sleep(400); setTime('11:00'); await sleep(50); btn('변경 적용').click(); await sleep(400); row().click(); await sleep(400); btn('2시간').click(); await sleep(50); btn('변경 적용').click(); await sleep(400);`],
    ['바꿨다가 기본값으로', `row().click(); await sleep(400); setTime('11:00'); await sleep(50); btn('변경 적용').click(); await sleep(400); row().click(); await sleep(400); setTime('09:00'); await sleep(50); btn('변경 적용').click(); await sleep(400);`],
    ['2시간 고르고 안 적용, 시각만', `row().click(); await sleep(400); btn('2시간').click(); await sleep(50); esc(); await sleep(400); row().click(); await sleep(400); setTime('11:00'); await sleep(50); btn('변경 적용').click(); await sleep(400);`],
  ];
  for (const [i, [name, code]] of cases.entries()) {
    const title = `새것${i}`;
    await page.open(`${web}/tasks/new`); await waitFor(async () => { if (!(await page.read()).text.includes('시간')) throw new Error('x'); }); await Bun.sleep(1200);
    await ev(`const i = document.querySelector('input[name=title]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '${title}'); i.dispatchEvent(new Event('input', { bubbles: true })); await sleep(50); ${code} const s = [...document.querySelectorAll('button[type=submit]')].at(-1); s.click(); await sleep(1200);`);
    const [r] = await sql`select start_at, duration_min from tasks where title = ${title} order by created_at desc limit 1`; say(`새 업무, ${name}: ${JSON.stringify(r ?? null)}`);
  }
});
await teardown(); process.exit(0);
