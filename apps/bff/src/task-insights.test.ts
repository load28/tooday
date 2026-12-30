import { describe, expect, it } from 'bun:test';
import { taskInsightsResponseSchema, taskSchema } from '@tooday/shared';
import * as v from 'valibot';
import { postJson, setup, signup, type TestApp, trpcPath, unwrapTrpcData } from '#bff/app.fixture';
import { OVERDUE_LIMIT } from '#bff/modules/task/insights';
import { authHeader, createProject, createTask, signupOther, TASK_INPUT, updateTask } from '#bff/task.fixture';
import { PRIVATE_CACHE_CONTROL } from '#bff/trpc/cache';

describe('task.insights — 인사이트 탭 (T050)', () => {
  const TODAY = '2026-07-29';

  function insightsPath(input: unknown): string {
    return `${trpcPath('task.insights')}?input=${encodeURIComponent(JSON.stringify(input))}`;
  }

  async function fetchInsights(app: TestApp, token: string, input: unknown = { today: TODAY, days: 7 }) {
    const res = await app.request(insightsPath(input), { headers: authHeader(token) });
    return { res, data: await unwrapTrpcData({ res, schema: taskInsightsResponseSchema }) };
  }

  async function createAndGet(app: TestApp, token: string, input: Record<string, unknown>) {
    const res = await createTask(app, token, { ...TASK_INPUT, ...input });
    const { task } = await unwrapTrpcData({ res, schema: v.object({ task: taskSchema }) });
    return task;
  }

  it('인증 없이는 401을 반환한다', async () => {
    const { app } = setup();
    const res = await app.request(insightsPath({ today: TODAY, days: 7 }));
    expect(res.status).toBe(401);
  });

  it('7·28 외의 기간이나 잘못된 날짜는 400을 반환한다', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    expect((await app.request(insightsPath({ today: TODAY, days: 30 }), { headers: authHeader(token) })).status).toBe(400);
    expect((await app.request(insightsPath({ today: '2026/07/29', days: 7 }), { headers: authHeader(token) })).status).toBe(400);
  });

  it('새 유저는 빈 지표 + 표본 부족이며, 프라이빗 no-store로 내려간다', async () => {
    const { app } = setup();
    const { token } = await signup(app);

    const { res, data } = await fetchInsights(app, token, { today: TODAY, days: 28 });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe(PRIVATE_CACHE_CONTROL);
    expect(data.period).toEqual({ from: '2026-07-01', to: '2026-07-28', days: 28 });
    expect(data.insufficient).toBe(true);
    expect(data.daily).toHaveLength(28);
    expect(data.insights).toEqual([]);
    expect(data.overdue).toEqual({ count: 0, tasks: [] });
  });

  it('오늘·삭제·타 유저 태스크는 지표에서 빠지고, 밀린 일은 기간 무관 미완료만 담긴다', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const project = await createProject(app, token);

    const done = await createAndGet(app, token, { title: '완료', date: '2026-07-23', projectId: project.id });
    await updateTask(app, token, { id: done.id, patch: { status: 'done' } });
    const late = await createAndGet(app, token, { title: '창 안 미완료', date: '2026-07-24' });
    const old = await createAndGet(app, token, { title: '오래된 미완료', date: '2026-05-01' });
    await createAndGet(app, token, { title: '오늘', date: TODAY });
    const removed = await createAndGet(app, token, { title: '삭제', date: '2026-07-25' });
    await app.request(trpcPath('task.delete'), postJson({ input: { id: removed.id }, headers: authHeader(token) }));
    const prev = await createAndGet(app, token, { title: '직전 기간', date: '2026-07-20' });

    const other = await signupOther(app);
    await createTask(app, other.token, { ...TASK_INPUT, title: '남의 것', date: '2026-07-24' });

    const { data } = await fetchInsights(app, token);
    expect(data.summary).toMatchObject({ plannedCount: 2, doneCount: 1, completionRate: 0.5, completionRateDelta: null });
    expect(data.byProject).toEqual([
      { projectId: project.id, name: project.name, color: project.color, plannedCount: 1, doneCount: 1, completionRate: 1 },
      { projectId: null, name: null, color: null, plannedCount: 1, doneCount: 0, completionRate: 0 },
    ]);
    expect(data.overdue.count).toBe(3);
    expect(data.overdue.tasks.map((task) => task.id)).toEqual([old.id, prev.id, late.id]);
    expect(data.insights).toEqual([{ kind: 'overdue', severity: 'warning', params: { count: 3 } }]);

    // 남의 인사이트에는 내 데이터가 섞이지 않는다
    const { data: otherData } = await fetchInsights(app, other.token);
    expect(otherData.summary.plannedCount).toBe(1);
    expect(otherData.overdue.count).toBe(1);
  });

  it('밀린 일이 싣는 수보다 많아도 개수와 진단은 전체를 센다 (T376)', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const count = OVERDUE_LIMIT + 1;
    for (let i = 0; i < count; i += 1) await createTask(app, token, { ...TASK_INPUT, date: '2026-05-01' });

    const { data } = await fetchInsights(app, token);
    expect(data.overdue.tasks).toHaveLength(OVERDUE_LIMIT);
    expect(data.overdue.count).toBe(count);
    expect(data.insights).toEqual([{ kind: 'overdue', severity: 'critical', params: { count } }]);
  });

  it('직전 기간 태스크로 completionRateDelta를 계산한다', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    // 직전 7일(07-15~07-21) 5개 전부 미완료, 이번 7일(07-22~07-28) 1개 완료
    for (const date of ['2026-07-15', '2026-07-16', '2026-07-17', '2026-07-18', '2026-07-19']) {
      await createTask(app, token, { ...TASK_INPUT, date });
    }
    const current = await createAndGet(app, token, { date: '2026-07-22' });
    await updateTask(app, token, { id: current.id, patch: { status: 'done' } });

    const { data } = await fetchInsights(app, token);
    expect(data.summary.completionRateDelta).toBe(100);
  });
});
