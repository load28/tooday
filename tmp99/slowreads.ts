import type { AppRouter } from '@tooday/bff';
import { createTRPCClient, httpLink } from '@trpc/client';
import { QueryObserver } from '@tanstack/react-query';
import { createTaskServerCache } from '@/entities/task/server-cache';
const api = 'http://localhost:3002';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const signup = async () => {
  const answer = await fetch(`${api}/trpc/auth.signup`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native', origin: 'http://localhost:3000' }, body: JSON.stringify({ email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' }) });
  return (await answer.json()).result.data as { user: { id: string }; accessToken: string };
};
const { user, accessToken } = await signup();
const COUNT = 1500; const projectId = crypto.randomUUID();
{
  const { SQL } = await import('bun'); const sql = new SQL(process.env.PG_TEST_URL!);
  await sql.unsafe(`insert into projects (id, user_id, name, color, position, sync_seq) select '${projectId}', '${user.id}', '앱', 'blue', 'a', 1`).catch((e) => console.log(String(e)));
  await sql.unsafe(`insert into tasks (id, user_id, project_id, title, date, start_at, duration_min, status, position, sync_seq) select gen_random_uuid(), '${user.id}', '${projectId}', 'x', to_char(now() - ((n % 40) || ' days')::interval, 'YYYY-MM-DD'), '09:00', 30, 'todo', 'a' || n, 1 from generate_series(1, ${COUNT}) n`).catch((e) => console.log(String(e)));
  await sql.unsafe(`insert into sync_counters (user_id, seq) values ('${user.id}', 1) on conflict (user_id) do update set seq = 1`).catch((e) => console.log(String(e)));
  await sql.close();
}
function open(delayMs: number) {
  const stats = { sent: 0, now: 0, most: 0 };
  const rpc = createTRPCClient<AppRouter>({ links: [httpLink({ url: `${api}/trpc`, headers: { authorization: `Bearer ${accessToken}` }, fetch: async (input, init) => {
    const aggregate = /task\.(insights|projects)/.test(String(input));
    if (aggregate) { stats.sent++; stats.now++; stats.most = Math.max(stats.most, stats.now); }
    const { signal, ...rest } = (init ?? {}) as RequestInit;
    const travel = (async () => { await sleep(delayMs / 2); const answer = await fetch(input as string, rest); const body = await answer.text(); await sleep(delayMs / 2); return new Response(body, answer); })();
    const aborted = new Promise<never>((_, reject) => { if (signal?.aborted) reject(signal.reason); signal?.addEventListener('abort', () => reject(signal.reason)); });
    try { return await Promise.race([travel, aborted]); } finally { if (aggregate) stats.now--; }
  } })] });
  const cache = createTaskServerCache(user.id, {
    snapshot: (scope, signal) => rpc.task.snapshot.query(scope, { signal }), changes: (request, signal) => rpc.task.changes.query(request, { signal }),
    update: (input, signal) => rpc.task.update.mutate(input, { signal }), create: (input, signal) => rpc.task.create.mutate(input, { signal }), remove: (id, signal) => rpc.task.delete.mutate({ id }, { signal }),
    createProject: (input, signal) => rpc.task.createProject.mutate(input, { signal }), subscribe: () => () => {}, summaries: (signal) => rpc.task.projects.query(undefined, { signal }), insights: (input, signal) => rpc.task.insights.query(input, { signal }),
  }, { realtime: false });
  return { cache, stats, rpc };
}
const bffReads = async () => { await sleep(300); return (await Bun.file('/tmp/bff.log').text()).split('\n').filter((l) => /"path":"\/trpc\/task\.(insights|projects)"/.test(l)).map((l) => JSON.parse(l).durationMs as number); };
const slow = process.env.SLOW;
for (const gapMs of [300, 0]) {
  const { cache, rpc } = open(40);
  await cache.preload({ kind: 'range', from: day(-30), to: day(0) }); await cache.preloadSummaries();
  const insights = new QueryObserver(cache.insights.client, cache.insights.options({ today: day(0), days: 28 })); insights.subscribe(() => {});
  const summary = cache.summaryView(); summary.subscribeChanges(() => {});
  while (!insights.getCurrentResult().isSuccess) await sleep(5);
  await sleep(300);
  const done = () => insights.getCurrentResult().data!.summary.doneCount; const goal = done() + 20;
  const targets = [...cache.tasks.values()].filter((t) => t.status === 'todo' && t.date < day(0) && t.date > day(-25)).slice(0, 20);
  const before = (await bffReads()).length;
  await Promise.all(targets.map(async ({ id }, i) => { await sleep(i * gapMs); await cache.commands.setTaskStatus({ taskId: id, status: 'done' }); }));
  const saved = performance.now(); await sleep(100);
  const from = performance.now();
  const screen = await rpc.task.snapshot.query({ kind: 'range', from: day(1), to: day(7) }).then(() => '열림', (error) => `실패 ${error.data?.httpStatus} ${error.data?.appCode}`);
  const opened = performance.now() - from;
  while (done() !== goal && performance.now() - saved < 25000) await sleep(5);
  const shown = performance.now() - saved; await sleep(3000);
  console.log(`집계 하나 ${slow}ms, 저장 20번(${gapMs}ms 간격): 저장 직후 새 화면 ${screen} ${(opened / 1000).toFixed(1)}초, 인사이트 마지막 값 ${(shown / 1000).toFixed(1)}초 뒤${done() === goal ? '' : ' (아직 옛 값)'}, BFF가 받은 집계 ${(await bffReads()).length - before}`);
  await cache.dispose();
}
process.exit(0);
