import { appendFileSync } from 'node:fs';
import type { Project, Task, TaskChange, TaskScope } from '@tooday/shared';
import { it, vi } from 'vitest';
import { createTaskCacheSession } from '@/entities/task/cache-session';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { matchesScope, scopeKey } from '@/entities/task/scope';

const out = (l: string) => appendFileSync(process.env.OUT ?? '/tmp/o', `## ${l}\n`);
const real = process.hrtime.bigint.bind(process.hrtime);
const rng = (seed: number) => { let x = (seed * 2654435761) >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; };
type View = Exclude<TaskScope, { kind: 'projects' }>;
const VIEWS: View[] = [{ kind: 'range', from: '2026-09-14', to: '2026-09-20' }, { kind: 'range', from: '2026-09-21', to: '2026-09-27' }, { kind: 'project', projectId: 'p1' }, { kind: 'project', projectId: 'p2' }, { kind: 'task', id: 'a1' }, { kind: 'task', id: 'a4' }];
const DATES = ['2026-09-16', '2026-09-18', '2026-09-23', '2026-08-01'] as const; const PIDS = ['p1', 'p2', null] as const;
const text = (t: Task) => `${t.id}|${t.title}|${t.date}|${t.projectId}|${t.status}|${t.version}`;
const strip = ({ syncSeq: _s, deleted: _d, ...t }: TaskChange): Task => t;

async function world(seed: number, trace?: (l: string) => void) {
  const r = rng(seed), net = rng(seed + 77); for (let i = 0; i < 8; i++) { r(); net(); }
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)] as T;
  vi.spyOn(Math, 'random').mockImplementation(rng(seed + 5));
  const bad: Record<'back' | 'vanish' | 'revive' | 'mask' | 'foreign' | 'slow' | 'end' | 'status', string[]> = { back: [], vanish: [], revive: [], mask: [], foreign: [], slow: [], end: [], status: [] };
  const last: { key: string; at: number; seq: number; now: number }[] = []; let failing = false, stuck = 0, asksMost = 0;
  function server(user: string) {
    const projects: Project[] = [{ id: 'p1', name: 'A', color: 'blue' }, { id: 'p2', name: 'B', color: 'mint' }];
    let seq = 6, pruned = 0; const listeners = new Set<() => void>();
    const rows = new Map<string, TaskChange>();
    for (let i = 1; i <= 6; i++) { const id = `${user === 'u1' ? 'a' : 'b'}${i}`; rows.set(id, { id, projectId: pick(PIDS), title: user, date: pick(DATES), startAt: `0${i}:00`, durationMin: 30, status: 'todo', version: 1, syncSeq: i, deleted: false }); }
    const live = () => [...rows.values()].filter((x) => !x.deleted);
    const ping = () => { for (const l of listeners) setTimeout(l, 5 + net() * 60); };
    const write = (id: string, p: Partial<TaskChange>) => { const x = rows.get(id); if (!x || x.deleted) throw new Error('없음'); const y = { ...x, ...p, version: x.version + 1, syncSeq: ++seq }; rows.set(id, y); ping(); return strip(structuredClone(y)); };
    const make = (t: Task) => { rows.set(t.id, { ...t, syncSeq: ++seq, deleted: false }); ping(); return structuredClone(t); };
    const prune = () => { for (const [id, x] of rows) if (x.deleted) { rows.delete(id); pruned = seq; } };
    const go = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
    const open = new Map<string, number>();
    // 요청마다 가는 길, 오는 길의 시간이 따로다. 끊긴 신호를 보지 않는 서버라 답은 늦게라도 온다.
    async function call<T>(read: boolean, key: string, work: () => T): Promise<T> {
      const n = (open.get(key) ?? 0) + 1; open.set(key, n); if (key.startsWith('snap')) asksMost = Math.max(asksMost, n);
      try {
        await go(net() * net() * 400);
        if (read) { if (failing && net() < 0.7) throw new Error('503'); const v = structuredClone(work()); const asOf = seq; await go(net() * net() * (net() < 0.1 ? 6000 : 500)); last.push({ key, at: Date.now(), seq: asOf, now: seq }); if (v === null) last.push({ key: '만료', at: Date.now(), seq: asOf, now: seq }); return v; }
        const fate = net(); if (fate > 0.9) throw new Error('503');
        if (fate > 0.8) { stuck++; await go(5000 + net() * 24_000); throw new Error('timeout'); }
        const v = structuredClone(work());
        if (fate < 0.4) { stuck++; await go(2000 + net() * 27_000); if (fate < 0.12) throw new Error('timeout'); } else await go(net() * 300);
        return v;
      } finally { open.set(key, (open.get(key) ?? 1) - 1); }
    }
    const transport: TaskTransport = {
      snapshot: (s) => call(true, `snap ${scopeKey(s)}`, () => ({ tasks: live().filter((t) => matchesScope(t, s)).map(strip), projects, cursor: seq })),
      changes: async ({ cursor }) => { const v = await call(true, 'delta', () => (cursor < pruned ? null : { tasks: [...rows.values()].filter((x) => x.syncSeq > cursor), projects: [], cursor: seq, hasMore: false })); if (!v) throw new SyncCursorExpiredError(); return v; },
      update: ({ id, patch }) => call(false, `save ${id}`, () => ({ task: write(id, patch) })),
      create: (i) => call(false, `make ${i.id}`, () => ({ task: make({ projectId: null, startAt: '10:00', durationMin: 30, ...i, status: 'todo', version: 1 } as Task) })),
      remove: (id) => call(false, `del ${id}`, () => { write(id, { deleted: true }); return { id }; }),
      createProject: async () => { throw new Error('x'); },
      subscribe: (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
      summaries: async () => ({ projects: [] }), insights: async () => EMPTY_INSIGHTS,
    };
    return { user, rows, live, write, make, prune, transport };
  }
  let sv = { u1: server('u1'), u2: server('u2') } as const; let who: 'u1' | 'u2' = 'u1';
  const session = createTaskCacheSession((u) => sv[u as 'u1' | 'u2'].transport, true);
  let data = session.get(who); let epoch = 0;
  const mounted = new Map<string, { v: View; stop(): void }>(); const busy = new Map<string, number>(); const cool = new Set<string>();
  const optimistic = new Map<string, { n: number; patch: Partial<Task> }>();
  const top = new Map<string, number>(); const was = new Map<string, Set<string>>(); const gone = new Set<string>(); let log = '처음'; let expired = false; const pending = new Set<Promise<unknown>>();
  const why = (id: string) => { const row = sv[who].rows.get(id); const near = last.filter((x) => Date.now() - x.at <= 30 && x.key.startsWith('snap')); const old = near.some((x) => x.seq < (row?.syncSeq ?? Number.POSITIVE_INFINITY)); const re = last.some((x) => x.key === '만료' && Date.now() - x.at < 40_000); return `${old ? '[옛 스냅샷]' : near.length ? '[스냅샷]' : '[스냅샷 없음]'}${re ? '[만료 뒤]' : ''}`; };
  const see = (v: View, how: string) => {
    const k = scopeKey(v); const list = [...data.taskView(v).values()] as Task[]; const now = new Map(list.map((t) => [t.id, t])); const s = sv[who];
    for (const id of now.keys()) if (!id.startsWith(who === 'u1' ? 'a' : 'b')) bad.foreign.push(`${log} ${id}`);
    for (const id of was.get(k) ?? []) { const x = s.rows.get(id); if (!now.has(id) && !busy.get(id) && !cool.has(id) && x && !x.deleted && matchesScope(x, v) && (settledIn.get(`${k} ${id}`) ?? 0) === x.version) bad.vanish.push(`${why(id)} ${log} ${how} ${id}@${k}`); }
    for (const [id, t] of now) {
      const o = optimistic.get(id); if (how !== '알림' && !cool.has(id) && o?.n === 1 && busy.get(id) === 1) { for (const [f, val] of Object.entries(o.patch)) if (t[f as keyof Task] !== val) bad.mask.push(`${why(id)} ${log} ${how} ${id} ${f}=${t[f as keyof Task]}`); }
      if (busy.get(id)) continue;
      const x = s.rows.get(id); if (x && !x.deleted && x.version === t.version) settledIn.set(`${k} ${id}`, t.version);
      if (t.version < (top.get(id) ?? 0)) bad.back.push(`${why(id)} ${log} ${how} ${id} ${top.get(id)}>${t.version}`);
      if (gone.has(id) && !expired) bad.revive.push(`${why(id)} ${log} ${how} ${id}@${k}`);
      top.set(id, Math.max(t.version, top.get(id) ?? 0));
    }
    for (const id of was.get(k) ?? []) if (!now.has(id) && (s.rows.get(id)?.deleted ?? true)) gone.add(id);
    was.set(k, new Set(now.keys()));
  };
  const settledIn = new Map<string, number>();
  const all = (how: string) => { for (const { v } of mounted.values()) see(v, how); cool.clear(); };
  const act = (id: string, make: () => Promise<unknown>, patch?: Partial<Task>) => {
    const mine = epoch; busy.set(id, (busy.get(id) ?? 0) + 1); if (patch) { const o = optimistic.get(id); optimistic.set(id, { n: (o?.n ?? 0) + 1, patch }); }
    const p = make().catch(() => {}).then(() => { if (mine !== epoch) return; busy.set(id, (busy.get(id) ?? 1) - 1); cool.add(id); if (patch) { const o = optimistic.get(id); if (o) o.n--; } });
    pending.add(p); void p.finally(() => pending.delete(p));
  };
  const openView = (v: View) => { const k = scopeKey(v), mine = epoch, d = data; if (mounted.has(k)) return; const p = d.preload(v).then(() => { if (mine !== epoch || mounted.has(k)) return; const sub = d.taskView(v).subscribeChanges(() => { if (mine === epoch) see(v, '알림'); }); mounted.set(k, { v, stop: () => sub.unsubscribe() }); }, () => {}); pending.add(p); void p.finally(() => pending.delete(p)); };
  const run = async (ms: number) => { for (let t = 0; t < ms; t += 25) { await vi.advanceTimersByTimeAsync(25); all('화면'); } };
  openView(VIEWS[0] as View); await run(1500);
  let nid = 10;
  for (let i = 0; i < 40; i++) {
    const op = r(); const s = sv[who]; const mine = [...data.tasks.values()] as Task[]; const t = pick(mine); const x = pick(s.live());
    const patch: Partial<Task> = pick([{ status: 'done' }, { status: 'todo' }, { title: `제목${i}` }, { date: pick(DATES) }, { projectId: pick(PIDS) }]);
    if (op < 0.18) { const v = pick(VIEWS); log = `${i} 연다 ${scopeKey(v)}`; openView(v); }
    else if (op < 0.25) { const k = pick([...mounted.keys()]); log = `${i} 떠난다 ${k}`; if (k) { mounted.get(k)?.stop(); mounted.delete(k); was.delete(k); } }
    else if (op < 0.5) { if (t && !(patch.title === undefined && patch.status === undefined && patch.date === undefined && patch.projectId === undefined)) { log = `${i} 저장 ${t.id} ${JSON.stringify(patch)}`; const c = data.commands; act(t.id, () => (patch.status ? c.setTaskStatus({ taskId: t.id, status: patch.status }) : patch.title ? c.renameTask({ taskId: t.id, title: patch.title }) : patch.date ? c.moveTaskToDate({ taskId: t.id, date: patch.date }) : c.moveTaskToProject({ taskId: t.id, projectId: patch.projectId ?? null })), patch); } }
    else if (op < 0.55) { const id = `${who === 'u1' ? 'a' : 'b'}${nid++}`; log = `${i} 만든다 ${id}`; act(id, () => data.commands.createTask({ id, title: '새', projectId: pick(PIDS), date: pick(DATES), startAt: '10:00', durationMin: 30 })); }
    else if (op < 0.6) { if (t) { log = `${i} 지운다 ${t.id}`; act(t.id, () => data.commands.deleteTask({ taskId: t.id })); } }
    else if (op < 0.76) { if (x) { log = `${i} 다른 기기 ${x.id}`; s.write(x.id, patch); } }
    else if (op < 0.81) { if (x) { log = `${i} 다른 기기 지움 ${x.id}`; s.write(x.id, { deleted: true }); } }
    else if (op < 0.84) { log = `${i} 다른 기기 만듦`; s.make({ id: `${who === 'u1' ? 'a' : 'b'}${nid++}`, title: '남', projectId: pick(PIDS), date: pick(DATES), startAt: '11:00', durationMin: 30, status: 'todo', version: 1 }); }
    else if (op < 0.87) { log = `${i} 표식 정리`; s.prune(); expired = true; }
    else if (op < 0.93) { failing = !failing; log = `${i} 읽기 실패 ${failing}`; }
    else if (op < 0.96) {
      log = `${i} 계정 바꿈`; epoch++; for (const m of mounted.values()) m.stop(); mounted.clear(); busy.clear(); optimistic.clear(); top.clear(); was.clear(); gone.clear(); settledIn.clear(); who = who === 'u1' ? 'u2' : 'u1'; expired = false;
      data = session.get(who); openView(VIEWS[0] as View);
    }
    trace?.(`${Date.now()} ${log}`);
    await run(pick([0, 25, 100, 400, 1500, 6000]));
    const asked = Date.now(); void asked;
  }
  failing = false; log = '마무리'; await run(1000); await vi.advanceTimersByTimeAsync(Number(process.env.TAIL ?? 95_000)); all('끝');
  if ([...busy.values()].some((n) => n > 0)) bad.end.push('안 끝난 저장');
  await Promise.race([data.pull().catch(() => bad.end.push('당기기 실패')), vi.advanceTimersByTimeAsync(20_000)]);
  for (const v of VIEWS) { openView(v); }
  await vi.advanceTimersByTimeAsync(30_000); all('끝');
  for (const v of VIEWS) {
    if (!mounted.has(scopeKey(v))) { bad.end.push(`안 열림 ${scopeKey(v)} ${data.taskView(v).status}`); continue; }
    const want = sv[who].live().filter((t) => matchesScope(t, v)).map((t) => text(strip(t))).sort().join(), got = ([...data.taskView(v).values()] as Task[]).map(text).sort().join();
    if (want !== got) bad.end.push(`${scopeKey(v)} 서버 ${want} 화면 ${got}`);
    if (data.taskView(v).status !== 'ready') bad.status.push(`${scopeKey(v)} ${data.taskView(v).status}`);
  }
  for (const m of mounted.values()) m.stop(); await session.clear(); await vi.advanceTimersByTimeAsync(60_000);
  return { bad, stuck, asksMost };
}
it('긴 무작위', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
  const start = real(), budget = BigInt(process.env.BUDGET ?? '60') * 1_000_000_000n; const kinds: Record<string, number> = {}; const total: Record<string, number> = {}; let n = 0, stuck = 0, most = 0; const ex: string[] = [];
  const only = process.env.SEEDS?.split(',').map(Number);
  for (let i = 0, seed = 0; only ? i < only.length : real() - start < budget; i++) {
    seed = only ? (only[i] as number) : Number(process.env.FROM ?? 0) + 1 + i;
    const { bad, stuck: k, asksMost } = await world(seed); n++; stuck += k; most = Math.max(most, asksMost);
    for (const [what, list] of Object.entries(bad)) if (list.length) { total[what] = (total[what] ?? 0) + 1; const kind = `${what} ${/^(\[.*\]) /.exec(list[0] ?? '')?.[1]?.split(' ')[0] ?? ''}`; kinds[kind] = (kinds[kind] ?? 0) + 1; if (only || (kinds[kind] ?? 0) <= 1) ex.push(`${what} seed ${seed}: ${list.slice(0, 2).join(' ; ')}`.slice(0, 500)); }
  }
  out(`순서 ${n}, 멈춘 저장 ${stuck}, 같은 범위 함께 ${most}, 어긋남 ${JSON.stringify(total)} ${JSON.stringify(kinds)}`); for (const e of ex) out(e);
}, 900_000);
