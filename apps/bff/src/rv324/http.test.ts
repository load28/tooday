// @ts-nocheck
import { expect, it } from 'bun:test';
import { SqlUserStore, SqlRefreshTokenStore } from '#bff/modules/auth/adapters/sql';
import * as NS from '#bff/modules/task/adapters/sql';
import { SqlUserReader } from '#bff/modules/user/adapters/sql';
import { testConfig } from '#bff/platform/config/testing';
import { testDatabase } from '#bff/platform/db/testing';
import * as NT from '#bff/testing';
import * as OS from '../../tmp-old/src/modules/task/adapters/sql';
import * as OT from '../../tmp-old/src/testing';
function rng(seed) { let s = seed; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; }
const free = { hit: async () => ({ allowed: true, retryAfterMs: 0 }) };
const H = { 'X-Client': 'native', 'Content-Type': 'application/json', Origin: 'http://localhost:3000' };
it('HTTP answers of main and PR are the same', async () => {
  const config = testConfig({ accessTtlMs: 3_600_000 }); const db = await testDatabase();
  const common = { config, rateLimiters: { memory: free, open: free } };
  const refreshTokens = new SqlRefreshTokenStore({ db, idleTtlMs: 9e6, absoluteTtlMs: 9e6, reuseGraceMs: 0 });
  const sqlDeps = (S) => ({ ...common, users: new SqlUserStore(db), userReader: new SqlUserReader(db), refreshTokens, tasks: new S.SqlTaskStore(db, 10000), projects: new S.SqlProjectStore(db, 200), taskSync: new S.SqlTaskSyncReader(db) });
  const apps = { sn: NT.testApp(sqlDeps(NS)), so: OT.testApp(sqlDeps(OS)), mn: NT.testApp({ ...common, ...NT.memoryStores(config) }), mo: OT.testApp({ ...common, ...OT.memoryStores(config) }) };
  const post = (app, p, input, t) => app.request(`/trpc/${p}`.replace('/trpc', globalThis.EP), { method: 'POST', headers: { ...H, ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: JSON.stringify(input ?? {}) });
  const get = (app, p, input, t) => app.request(`${globalThis.EP}/${p}${input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`}`, { headers: { ...H, Authorization: `Bearer ${t}` } });
  globalThis.EP = (await import('@tooday/shared')).TRPC_ENDPOINT;
  const tok = { s: [], mn: [], mo: [] };
  for (const [k, app] of [['s', apps.sn], ['mn', apps.mn], ['mo', apps.mo]]) for (const n of ['x', 'y']) {
    const res = await post(app, 'auth.signup', { email: `${n}@tooday.app`, password: 'tooday-pass-123', name: n }); expect(res.status).toBe(200); tok[k].push((await res.json()).result.data.accessToken);
  }
  const view = async (res) => { const b = await res.json(); return { status: res.status, cache: res.headers.get('cache-control'), body: b.error ? b.error.data.appCode ?? b.error.data.code : b.result.data }; };
  const srt = (v) => { const b = v.body; if (b?.tasks && b.hasMore === undefined) b.tasks.sort((p, q) => (p.date + p.startAt + p.id).localeCompare(q.date + q.startAt + q.id)); return v; };
  const each = (u, f) => Promise.all([f(apps.sn, tok.s[u]), f(apps.so, tok.s[u]), f(apps.mn, tok.mn[u]), f(apps.mo, tok.mo[u])].map(async (x) => srt(await view(await x))));
  const r = rng(324); const int = (n) => Math.floor(r() * n); const ids = [], pids = []; let compared = 0; const codes = {};
  const D = Array.from({ length: 30 }, (_, i) => `2026-07-${String(i + 1).padStart(2, '0')}`);
  const nid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`; let n = 1;
  for (let i = 0; i < 260; i += 1) {
    const u = int(2); const k = r(); let p, input;
    if (k < 0.45) { const id = nid(n++); ids.push(id); p = 'task.create'; input = { id, title: `t${i}`, projectId: r() < 0.5 && pids.length ? pids[int(pids.length)] : null, date: D[int(30)], startAt: '09:00', durationMin: 30 }; }
    else if (k < 0.7 && ids.length) { p = 'task.update'; input = { id: ids[int(ids.length)], patch: { status: ['todo', 'doing', 'done'][int(3)] } }; }
    else if (k < 0.85 && ids.length) { p = 'task.delete'; input = { id: ids[int(ids.length)] }; }
    else { const id = nid(n++); pids.push(id); p = 'task.createProject'; input = { id, name: `p${i}`, color: 'mint' }; }
    const w = await Promise.all([post(r() < 0.5 ? apps.sn : apps.so, p, input, tok.s[u]), post(apps.mn, p, input, tok.mn[u]), post(apps.mo, p, input, tok.mo[u])].map(async (x) => view(await x)));
    expect(w[1]).toEqual(w[0]); expect(w[2]).toEqual(w[0]);
    if (i % 5) continue;
    for (const v of [0, 1]) for (const [q, input] of [['task.insights', { today: '2026-07-29', days: 7 }], ['task.insights', { today: '2026-07-20', days: 28 }], ['task.insights', { today: D[int(30)], days: 7 }], ['task.changes', { cursor: 0 }], ['task.changes', { cursor: int(40), limit: 1 + int(4) }], ['task.changes', { cursor: 0, limit: 2 }], ['task.range', { from: D[3], to: D[20] }], ['task.byId', { id: ids[0] ?? nid(999) }], ['task.project', { projectId: pids[0] ?? nid(999) }], ['task.projects', undefined], ['task.snapshot', { kind: 'range', from: D[1], to: D[9] }], ['task.snapshot', { kind: 'projects' }]]) {
      const g = await each(v, (app, t) => get(app, q, input, t));
      for (const x of g.slice(1)) expect(x).toEqual(g[0]);
      codes[`${q} ${g[0].status}`] = (codes[`${q} ${g[0].status}`] ?? 0) + 1; compared += 1;
    }
  }
  console.log('## HTTP', compared, JSON.stringify(codes));
}, 300_000);
