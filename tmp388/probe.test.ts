import { it } from 'bun:test';
import { bearer, setup, setupSql, signup } from '#bff/app.fixture';
import { createProject, createTask, TASK_INPUT } from '#bff/task.fixture';
import { SYNC_CURSOR_MAX } from '@tooday/shared';
it('probe', async () => {
const o = 'http://localhost:3000';
const q = (i: unknown) => `input=${encodeURIComponent(JSON.stringify(i))}`;
const { app } = setup(); const { token, user } = await signup(app); const { id: P } = await createProject(app, token); await createTask(app, token, { ...TASK_INPUT, projectId: P });
const show = async (name: string, path: string, h: Record<string, string> = {}, method = 'GET', a = app) => { const r = await a.request(path, { method, headers: { ...bearer(token), Origin: o, 'Accept-Encoding': 'gzip', ...h } }); const b = await r.arrayBuffer(); const enc = r.headers.get('content-encoding'); const t = new TextDecoder().decode(enc === 'gzip' ? Bun.gunzipSync(b) : b); console.log(`## [길] ${name}: ${r.status} ${enc ?? '압축 안 함'} ${b.byteLength} te=${r.headers.get('transfer-encoding')} vary=${r.headers.get('vary')} | ${t.slice(0, 160).replace(/\n/g, ' ')}`); return t; };
const T = '/trpc/';
for (const p of ['task.projects', 'task%2Eprojects', '%74ask.projects', 'task%252Eprojects', 'TASK.projects', 'task.projects/', '/task.projects', 'task.projects%2F', './task.projects', 'x/../task.projects', 'task.projects,', ',task.projects', 'task.projects%2Cauth.getCurrentUser', 'task.projects,auth.getCurrentUser', 'auth.getCurrentUser%2Ctask.projects', 'auth.getCurrentUser', 'auth%2EgetCurrentUser', 'task.projects%00', 'task.projects;a', 'taskXprojects']) await show(p, T + p);
await show('batch 하나', `${T}task.projects?batch=1&input=%7B%7D`);
await show('batch 둘 jsonl', `${T}task.projects,auth.getCurrentUser?batch=1&input=%7B%7D`, { 'trpc-accept': 'application/jsonl' });
await show('batch 하나 jsonl', `${T}task.projects?batch=1&input=%7B%7D`, { 'trpc-accept': 'application/jsonl' });
await show('HEAD', `${T}task.projects`, {}, 'HEAD');
await show('POST', `${T}task.projects`, { 'content-type': 'application/json' }, 'POST');
for (const e of ['gzip;q=0', 'identity;q=1, gzip;q=0.5', '*;q=0', '*', 'GZIP', 'gzip;q=0, *', 'x-gzip', '', 'gzip;q=abc', 'zstd, br']) await show(`Accept-Encoding "${e}"`, `${T}task.projects`, { 'Accept-Encoding': e });
const M = 'zqxmark';
await show('400 틀린 값', `${T}task.range?${q({ from: M, to: M })}`);
await show('400 틀린 JSON', `${T}task.range?input=${M}`);
await show('400 snapshot', `${T}task.snapshot?${q({ kind: M })}`);
await show('404', `${T}task.project?${q({ projectId: '01980000-0000-7000-8000-0000000abcde' })}`);
await show('409', `${T}task.projects?account=${M}`);
await show('401 묶지 않음', `${T}task.projects`, { Authorization: `Bearer ${M}` });
await show('byId', `${T}task.byId?${q({ id: '01980000-0000-7000-8000-0000000abcde' })}`);
await show('큰 커서', `${T}task.changes?${q({ cursor: SYNC_CURSOR_MAX })}`);
const limited = setup({ rateLimits: { ...setup().config.rateLimits, trpcUser: { limit: 1, windowMs: 60000 } } } as any); const lt = (await signup(limited.app)).token;
for (let i = 0; i < 3; i++) { const r = await limited.app.request(`${T}task.projects`, { headers: { ...bearer(lt), Origin: o, 'Accept-Encoding': 'gzip' } }); console.log(`## [길] 한도 ${i}: ${r.status} ${r.headers.get('content-encoding')} retry-after=${r.headers.get('retry-after')} cors=${r.headers.get('access-control-allow-origin')} nosniff=${r.headers.get('x-content-type-options')} cc=${r.headers.get('cache-control')} ct=${r.headers.get('content-type')}`); }
const s = await setupSql(); const st = await signup(s.app); const sp = await createProject(s.app, st.token); await createTask(s.app, st.token, { ...TASK_INPUT, projectId: sp.id });
const DAY = '2031-03-07', ID = '01980000-0000-7000-8000-0000000abcde';
for (const [p, i, sent] of [['task.snapshot', { kind: 'range', from: DAY, to: DAY }, DAY], ['task.snapshot', { kind: 'task', id: ID }, ID], ['task.snapshot', { kind: 'project', projectId: ID }, ID], ['task.range', { from: DAY, to: DAY }, DAY], ['task.changes', { cursor: 7654321 }, '7654321'], ['task.changes', { cursor: 0, limit: 77 }, '77'], ['task.project', { projectId: ID }, ID]] as const) { const t = await (await s.app.request(`${T}${p}?${q(i)}`, { headers: { ...bearer(st.token), 'Accept-Encoding': 'identity' } })).text(); console.log(`## [SQL 되돌림] ${p} ${JSON.stringify(i)}: ${t.includes(sent) ? '있음' : '없음'}, 비밀 ${[st.token, st.refreshToken, st.user.id, st.user.email, st.user.name].filter((x) => t.includes(x)).length}`); }
}, 100000);
