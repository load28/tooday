import { it } from 'bun:test';
import { SIGNUP_BODY, postJson, setupSql, signup, trpcPath } from '#bff/app.fixture';
import { authHeader, TASK_INPUT } from '#bff/task.fixture';

const label = process.env.LABEL;
it('probe', async () => {
  void SIGNUP_BODY;
  const { app, db } = await setupSql();
  const { token } = await signup(app);
  const query = (p: string, input: object) =>
    app.request(`${trpcPath(p)}?input=${encodeURIComponent(JSON.stringify(input))}`, { headers: authHeader(token) });
  const mutate = (p: string, input: object) => app.request(trpcPath(p), postJson({ input, headers: authHeader(token) }));
  const show = async (name: string, res: Response) => {
    const body = await res.text();
    console.log(`## [${label}] ${name} | ${res.status} | ${res.ok ? 'ok' : JSON.stringify(JSON.parse(body).error.data)} | 문구 ${body.includes('달력에 있는 날짜여야 합니다')} | 날짜가 답에 ${body.includes('2026-02-30')}`);
    return res.ok ? JSON.parse(body).result.data : null;
  };
  const rows = async () => JSON.stringify(await db.selectFrom('tasks').select(['title', 'date', 'version']).orderBy('title').execute());
  const BAD = '2026-02-30';
  await show('생성', await mutate('task.create', { ...TASK_INPUT, title: '생성', date: BAD }));
  const { task } = await show('있는 날 생성', await mutate('task.create', { ...TASK_INPUT, title: '저장된 것', date: '2026-02-28' }));
  await show('수정 date', await mutate('task.update', { id: task.id, patch: { date: BAD } }));
  await show('수정 date와 title 함께', await mutate('task.update', { id: task.id, patch: { date: BAD, title: '바뀜' } }));
  await show('range from', await query('task.range', { from: BAD, to: '2026-03-06' }));
  await show('range to', await query('task.range', { from: '2026-02-24', to: BAD }));
  await show('snapshot from', await query('task.snapshot', { kind: 'range', from: BAD, to: '2026-03-06' }));
  await show('snapshot to', await query('task.snapshot', { kind: 'range', from: '2026-02-24', to: BAD }));
  await show('insights today', await query('task.insights', { today: BAD, days: 7 }));
  await show('기존 거절(형식)', await mutate('task.create', { ...TASK_INPUT, date: '2026/02/28' }));
  await show('기존 거절(기간)', await mutate('task.create', { ...TASK_INPUT, durationMin: 0 }));
  console.log(`## [${label}] 저장된 행 ${await rows()}`);

  await db.updateTable('tasks').set({ date: BAD }).where('id', '=', task.id).execute();
  for (const patch of [{ title: '새 제목' }, { status: 'done' }, { startAt: '11:00', durationMin: 30 }, { projectId: null }]) {
    await show(`저장된 없는 날, ${JSON.stringify(patch)}`, await mutate('task.update', { id: task.id, patch }));
  }
  await mutate('task.update', { id: task.id, patch: { status: 'todo' } });
  await show('저장된 없는 날, byId', await query('task.byId', { id: task.id }));
  await show('저장된 없는 날, range', await query('task.range', { from: '2026-02-24', to: '2026-03-02' }));
  await show('저장된 없는 날, changes', await query('task.changes', { cursor: 0 }));
  await show('저장된 없는 날, insights', await query('task.insights', { today: '2026-03-05', days: 7 }));
  console.log(`## [${label}] 저장된 행 ${await rows()}`);
  await show('저장된 없는 날, 있는 날로 옮기기', await mutate('task.update', { id: task.id, patch: { date: '2026-03-01' } }));
  console.log(`## [${label}] 저장된 행 ${await rows()}`);
});
