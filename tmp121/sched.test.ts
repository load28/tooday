import { test } from 'bun:test';
import { latency, post, signup, sql, V, w, waitFor, web } from './base.ts';
const press = (label: string) => waitFor(() => w.page.evaluate(`(() => { const e = [...document.querySelectorAll('button')].filter((b) => b.innerText.includes('${label}')).at(-1); if (!e || e.disabled || !Object.keys(e).some((k) => k.startsWith('__reactProps'))) throw new Error('none ${label}'); e.click(); })()`));
const setTime = (v: string) => waitFor(() => w.page.evaluate(`(() => { const e = document.querySelector('input[type=time]'); if (!e) throw new Error('none'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, '${v}'); e.dispatchEvent(new Event('input', { bubbles: true })); })()`));
const sees = (text: string) => waitFor(async () => { if (!(await w.page.read()).text.includes(text)) throw new Error('x ' + text); });
async function world() {
  await latency(0); const { id } = await signup(); const taskId = crypto.randomUUID();
  const today = await w.page.evaluate(`new Intl.DateTimeFormat('sv-SE').format(new Date())`);
  await post('task.create', { id: taskId, title: '업무 하나', date: today, startAt: '09:00', durationMin: 30, projectId: null });
  await w.page.open(`${web}/today`); await sees('업무 하나'); await Bun.sleep(1200);
  return { id, taskId };
}
const silent = (id: string) => sql`with c as (update sync_counters set seq = seq + 1 where user_id = ${id} returning seq) update tasks set duration_min = 90, version = version + 1, sync_seq = (select seq from c) where user_id = ${id}`;
const loud = (taskId: string) => post('task.update', { id: taskId, patch: { durationMin: 90 } });
const result = async (what: string, taskId: string) => { await Bun.sleep(1500); const [row] = await sql`select start_at, duration_min from tasks where id = ${taskId}`; console.log(`M|${V} ${what}: 저장된 값 ${row.start_at} ${row.duration_min}분`); };
test('신호 없이 바뀐 뒤 엶', async () => { const { id, taskId } = await world(); await silent(id); await press('업무 하나'); await sees('이 태스크 삭제'); await Bun.sleep(500); await press('시간'); await setTime('10:00'); await press('변경 적용'); await result('신호 없이 90분이 된 뒤 상세를 열고 시각만 바꿈', taskId); }, 60_000);
test('연 뒤 바뀜', async () => { const { taskId } = await world(); await press('업무 하나'); await sees('이 태스크 삭제'); await loud(taskId); await sees('1시간 30분'); await press('시간'); await setTime('10:00'); await press('변경 적용'); await result('상세를 연 뒤 90분이 되고 시각만 바꿈', taskId); }, 60_000);
test('시트를 연 뒤 바뀜', async () => { const { taskId } = await world(); await press('업무 하나'); await sees('이 태스크 삭제'); await press('시간'); await setTime('10:00'); await loud(taskId); await Bun.sleep(800); await press('변경 적용'); await result('시트를 열어 둔 사이 90분이 되고 시각만 바꿈', taskId); }, 60_000);
test('답이 늦음', async () => { const { id, taskId } = await world(); await silent(id); await latency(3000); await press('업무 하나'); await Bun.sleep(V === 'main' || V === 'T392' ? 3500 : 300); await press('시간'); await setTime('10:00'); await press('변경 적용'); await Bun.sleep(3500); await result('왕복 3초, 답이 오기 전에(먼저 열리는 판만) 시각만 바꿈', taskId); await latency(0); }, 60_000);
