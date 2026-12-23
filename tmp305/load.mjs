import http from 'node:http'; import { createRequire } from 'node:module'; import { spawn } from 'node:child_process'; import fs from 'node:fs';
const pg = createRequire(process.cwd() + '/x.js')('pg');
const agent = new http.Agent({ keepAlive: true, maxSockets: Infinity });
const DB = process.env.PG_TEST_URL; const label = process.argv[2]; const redis = process.env.USE_REDIS === '1';
const sql = new pg.Client({ connectionString: DB }); await sql.connect();
let proc, logs = '';
async function boot() {
  logs = '';
  proc = spawn('bun', ['src/index.ts'], { env: { ...process.env, DATABASE_URL: DB, BFF_PORT: '3999', BFF_RATE_LIMIT_SIGNUP_IP: '1000', ...(redis ? { REDIS_URL: process.env.REDIS_TEST_URL } : { REDIS_URL: '' }) } });
  proc.stdout.on('data', (d) => { logs += d; }); proc.stderr.on('data', (d) => { logs += d; });
  for (let i = 0; i < 200 && !logs.includes('server_started'); i++) await sleep(50);
  if (!logs.includes('server_started')) { console.log(logs); process.exit(1); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function req(token, path, { input, body, signal, ip } = {}) {
  const t = performance.now();
  return new Promise((ok) => {
    const done = (s, b) => ok({ s: String(s), ms: performance.now() - t, body: b });
    const q = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
    const r = http.request({ port: 3999, path: `/trpc/${path}${q}`, method: body ? 'POST' : 'GET', agent, signal, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'x-client': 'native', ...(body ? { 'content-type': 'application/json' } : {}) } }, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => done(res.statusCode, b)); res.on('error', () => done('cut', '')); });
    r.on('error', (e) => done(e.name === 'AbortError' ? 'abort' : 'err', ''));
    r.setTimeout(30000, () => r.destroy()); r.end(body ? JSON.stringify(body) : undefined);
  });
}
const password = `pw-${crypto.randomUUID()}`;
async function user(rows) {
  const r = await req(null, 'auth.signup', { body: { email: `${crypto.randomUUID()}@example.com`, password, name: 'u' } });
  const d = JSON.parse(r.body).result.data;
  await sql.query(`insert into tasks (id,user_id,title,date,start_at,duration_min,status,position,sync_seq) select gen_random_uuid(),$1,'회의 준비와 자료 정리',(date '2026-11-01' + (g % 60))::text,'09:00',30,case when g%3=0 then 'done' else 'todo' end,'a0',g from generate_series(1,$2::int) g`, [d.user.id, rows]);
  await sql.query('analyze tasks'); return { id: d.user.id, token: d.accessToken };
}
const OPS = { insights: ['task.insights', { today: '2026-12-23', days: 28 }], range: ['task.range', { from: '2026-11-01', to: '2026-12-31' }], projects: ['task.projects', undefined] };
const tally = (rs) => JSON.stringify(rs.reduce((a, r) => ({ ...a, [r.s]: (a[r.s] ?? 0) + 1 }), {}));
const pct = (rs, p) => { const x = rs.map((r) => r.ms).sort((a, b) => a - b); return Math.round(x[Math.min(x.length - 1, Math.floor(x.length * p))] ?? 0); };
function sampler() {
  let on = true; const peak = { all: 0, session: 0, data: 0 }; let n = 0, full = 0, open = 0, opened = '';
  const run = (async () => { while (on) {
    const { rows } = await sql.query(`select query from pg_stat_activity where datname=current_database() and state <> 'idle' and pid <> pg_backend_pid()`);
    if (n % 10 === 0) { const c = (await sql.query(`select case when query ~ 'sessions_valid_after|refresh_tokens' then 'session' when query ~ '"(tasks|projects)"|sync_counters|commit|begin' then 'data' else left(query, 30) end k, count(*)::int n from pg_stat_activity where datname=current_database() and pid <> pg_backend_pid() group by 1 order by 1`)).rows; const total = c.reduce((a, r) => a + r.n, 0); if (total > open) { open = total; opened = c.map((r) => `${r.k}:${r.n}`).join(','); } }
    const s = rows.filter((r) => /sessions_valid_after|refresh_tokens/.test(r.query)).length;
    n++; if (rows.length >= 10) full++; peak.all = Math.max(peak.all, rows.length); peak.session = Math.max(peak.session, s); peak.data = Math.max(peak.data, rows.length - s); await sleep(2);
  } })();
  return async () => { on = false; await run; return `peak=${JSON.stringify(peak)} full=${full}/${n} pool=${open} lastQuery=[${opened}]`; };
}
async function crowd(op, n, warm, extraWrites = 0) {
  const busy = await user(10000), other = await user(50);
  await req(other.token, 'task.range', { input: OPS.range[1] });
  if (warm) await req(busy.token, 'auth.getCurrentUser');
  let on = true; const seen = [];
  const probe = (async () => { while (on) { seen.push(await req(other.token, 'task.range', { input: { from: '2026-12-01', to: '2026-12-31' } })); await sleep(50); } })();
  await sleep(300); const stop = sampler(); const t = performance.now();
  const w = Array.from({ length: extraWrites }, () => req(busy.token, 'task.create', { body: { title: 't', projectId: null, date: '2026-12-01', startAt: '09:00', durationMin: 30 } }));
  const rs = await Promise.all(Array.from({ length: n }, () => req(busy.token, OPS[op][0], { input: OPS[op][1] })));
  const ws = await Promise.all(w); const total = Math.round(performance.now() - t); on = false; await probe;
  console.log(`${label} redis=${redis} delay=${process.env.DELAY ?? 0} ${op}x${n}${warm ? ' warm' : ' cold'}${extraWrites ? ` +writes ${tally(ws)}` : ''} | busy ${tally(rs)} ${total}ms | other n=${seen.length} ${tally(seen)} p50=${pct(seen, .5)} p95=${pct(seen, .95)} max=${pct(seen, 1)} | ${await stop()}`);
}
async function edits(gap) {
  const u = await user(10000); await req(u.token, OPS.insights[0], { input: OPS.insights[1] });
  const { rows } = await sql.query('select id from tasks where user_id=$1 limit 20', [u.id]);
  let last = [], ab = new AbortController(); const gone = []; let t;
  await Promise.all(rows.map(async (r, i) => { await sleep(i * gap); await req(u.token, 'task.update', { body: { id: r.id, patch: { status: 'done' } } });
    ab.abort(); ab = new AbortController(); t = performance.now(); last = [req(u.token, OPS.insights[0], { input: OPS.insights[1], signal: ab.signal }), req(u.token, OPS.projects[0], { signal: ab.signal })]; gone.push(...last); }));
  const [a, b] = await Promise.all(last);
  console.log(`${label} redis=${redis} edits20 gap=${gap} | last insights ${a.s} ${Math.round(a.ms)}ms projects ${b.s} ${Math.round(b.ms)}ms | all ${tally(await Promise.all(gone))}`);
}
async function shutdown(n) {
  const u = await user(10000); const all = Array.from({ length: n }, () => req(u.token, OPS.insights[0], { input: OPS.insights[1] }));
  await sleep(400); const t = performance.now(); const exit = new Promise((r) => proc.on('exit', (c) => r(c))); proc.kill('SIGTERM');
  const rs = await Promise.all(all); const code = await exit;
  console.log(`${label} redis=${redis} shutdown insightsx${n} | ${tally(rs)} exit=${code} after ${Math.round(performance.now() - t)}ms internal=${(logs.match(/trpc_internal_error/g) ?? []).length}`);
}
for (const s of process.argv[3].split(',')) {
  await boot();
  const [k, a, b, c] = s.split(':');
  if (k === 'crowd') await crowd(a, Number(b), c === 'warm', c === 'writes' ? 60 : 0);
  if (k === 'edits') await edits(Number(a));
  if (k === 'shutdown') await shutdown(Number(a));
  else { const gone = new Promise((r) => proc.on('exit', r)); proc.kill('SIGKILL'); await gone; }
}
await sql.end(); process.exit(0);
