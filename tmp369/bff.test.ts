import { it } from 'bun:test';
import { postJson, setupSql, signup, trpcPath } from '#bff/app.fixture';
import { authHeader, TASK_INPUT } from '#bff/task.fixture';

it('probe', async () => {
  const { app, db } = await setupSql();
  const { token } = await signup(app);
  const query = (p: string, input: object) =>
    app.request(`${trpcPath(p)}?input=${encodeURIComponent(JSON.stringify(input))}`, { headers: authHeader(token) });
  const mutate = (p: string, input: object) => app.request(trpcPath(p), postJson({ input, headers: authHeader(token) }));
  const show = async (name: string, res: Response) => {
    const body = JSON.parse(await res.text());
    console.log(`## ${name} | ${res.status} | ${res.ok ? JSON.stringify(body.result.data).slice(0, 400) : `${body.error.data.code} ${body.error.message}`}`);
    return res.ok ? body.result.data : null;
  };
  const BAD = '2026-02-30';
  const ID = '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b';
  const { project } = await show('프로젝트', await mutate('task.createProject', { name: 'p', color: 'blue' }));
  await show('생성', await mutate('task.create', { ...TASK_INPUT, id: ID, date: '2026-02-28' }));
  await db.updateTable('tasks').set({ date: BAD }).where('id', '=', ID).execute();
  await show('없는 날, 프로젝트 넣기', await mutate('task.update', { id: ID, patch: { projectId: project.id } }));
  await show('없는 날, 프로젝트 빼기', await mutate('task.update', { id: ID, patch: { projectId: null } }));
  await show('없는 날, 생성 다시 보내기(있는 날)', await mutate('task.create', { ...TASK_INPUT, id: ID, date: '2026-02-28' }));
  await show('없는 날, 생성 다시 보내기(없는 날)', await mutate('task.create', { ...TASK_INPUT, id: ID, date: BAD }));
  await show('같은 없는 날을 함께 보내는 수정', await mutate('task.update', { id: ID, patch: { date: BAD, title: 't' } }));
  await show('없는 날, 밀린 일', await query('task.insights', { today: '2026-03-05', days: 7 }));
  await show('없는 날, 지우기', await mutate('task.delete', { id: ID }));
  for (const date of ['0000-02-29', '0050-01-01', '9999-12-31', '2026-02-28 ', '2026-02-28Z', '2026-02-28\n', '+002026-02-28', '2026-2-28', '', 20260228, null])
    await show(`생성 ${JSON.stringify(date)}`, await mutate('task.create', { ...TASK_INPUT, date }));
  for (const today of ['0000-01-01', '0000-01-20', '9999-12-31'])
    await show(`인사이트 ${today}`, await query('task.insights', { today, days: 28 }));
});
