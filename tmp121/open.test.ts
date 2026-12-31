import { test } from 'bun:test';
import { api, latency, post, signup, sql, V, w, waitFor, web } from './base.ts';
const button = (text: string) => `[...document.querySelectorAll('button')].find((b) => b.innerText.includes('${text}'))`;
async function tap(title: string, limit = 5000) {
  await waitFor(() => w.page.evaluate(`(() => { const e = ${button(title)}; if (!e || !Object.keys(e).some((k) => k.startsWith('__reactProps'))) throw new Error('none'); })()`));
  return w.page.evaluate(`new Promise((done) => {
    performance.clearResourceTimings(); const e = ${button(title)}; const t0 = performance.now(); e.click();
    const tick = () => { const ms = Math.round(performance.now() - t0); const input = document.querySelector('input'); const shown = location.pathname.startsWith('/tasks/') && input?.value.includes('${title}');
      if (shown || ms > ${limit}) done((shown ? '보임 ' : '안 보임 ') + ms + 'ms, BFF 요청 ' + performance.getEntriesByType('resource').filter((r) => r.name.includes('/trpc/')).map((r) => r.name.split('/trpc/')[1].split('?')[0]).join(',') + (shown ? '' : ' 화면: ' + location.pathname + ' ' + document.body.innerText.replace(/\\s+/g, ' ').slice(0, 80))); else requestAnimationFrame(tick); };
    requestAnimationFrame(tick); })`);
}
const back = async (path: string) => { await w.page.evaluate('{ setTimeout(() => history.back()); }'); await waitFor(async () => { if ((await w.page.read()).path !== path) throw new Error('x'); }); await Bun.sleep(300); };
async function world() {
  const user = await signup();
  const projectId = crypto.randomUUID();
  await post('task.createProject', { id: projectId, name: '프로젝트 하나', color: 'blue' });
  const today = await w.page.evaluate(`new Intl.DateTimeFormat('sv-SE').format(new Date())`);
  for (let i = 0; i < 9; i++) await post('task.create', { id: crypto.randomUUID(), title: `업무 ${i}번`, date: today, startAt: '09:00', durationMin: 30, projectId });
  return { ...user, projectId };
}
for (const ms of [0, 100, 400]) test(`지연 ${ms}`, async () => {
  await latency(0); const { projectId } = await world();
  await latency(ms);
  await w.page.open(`${web}/today`); await waitFor(async () => { if (!(await w.page.read()).text.includes('업무 1번')) throw new Error('x'); }); await Bun.sleep(1500);
  for (const i of [1, 2, 3, 1]) { console.log(`M|${V} 지연 ${ms}ms 오늘에서 업무 ${i}번: ${await tap(`업무 ${i}번`)}`); await back('/today'); }
  await w.page.open(`${web}/projects/${projectId}`); await waitFor(async () => { if (!(await w.page.read()).text.includes('업무 1번')) throw new Error('x'); }); await Bun.sleep(1500);
  for (const i of [4, 5]) { console.log(`M|${V} 지연 ${ms}ms 프로젝트에서 업무 ${i}번: ${await tap(`업무 ${i}번`)}`); await back(`/projects/${projectId}`); }
}, 90_000);
test('신호를 놓침', async () => {
  await latency(0); const { id } = await world();
  await w.page.open(`${web}/today`); await waitFor(async () => { if (!(await w.page.read()).text.includes('업무 1번')) throw new Error('x'); }); await Bun.sleep(1500);
  await sql`with c as (update sync_counters set seq = seq + 1 where user_id = ${id} returning seq) update tasks set duration_min = 90, version = version + 1, sync_seq = (select seq from c) where user_id = ${id} and title = '업무 1번'`;
  console.log(`M|${V} 신호를 놓친 뒤 업무 1번: ${await tap('업무 1번')}`); for (const wait of [0, 100, 300, 1000]) { await Bun.sleep(wait); console.log(`M|${V}  +${wait} ${(await w.page.read()).text.match(/\d+시간[^\n]*|30분/)?.[0]}`); }
}, 90_000);
test('BFF가 멈춤', async () => {
  await latency(0); await world();
  await w.page.open(`${web}/today`); await waitFor(async () => { if (!(await w.page.read()).text.includes('업무 1번')) throw new Error('x'); }); await Bun.sleep(1500);
  await tap('업무 1번'); await back('/today');
  w.bff.kill('SIGSTOP'); console.log(`M|${V} BFF가 답하지 않음(멈춤), 업무 2번: ${await tap('업무 2번', 10000)}`); w.bff.kill('SIGCONT'); await Bun.sleep(2000);
}, 90_000);
test('BFF가 내려감', async () => {
  await latency(0); await world();
  await w.page.open(`${web}/today`); await waitFor(async () => { if (!(await w.page.read()).text.includes('업무 1번')) throw new Error('x'); }); await Bun.sleep(1500);
  await tap('업무 1번'); await back('/today');
  w.bff.kill('SIGKILL'); await w.bff.exited; console.log(`M|${V} BFF가 내려감, 업무 2번: ${await tap('업무 2번', 8000)}`);
}, 90_000);
void sql; void api;
