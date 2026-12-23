import { appendFileSync } from 'node:fs';
import { focusManager, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';
const go = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const out = (s: string) => appendFileSync('/tmp/out.txt', `${s}\n`);
const unhandled: unknown[] = [];
process.on('unhandledRejection', (e) => unhandled.push(e));
beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { focusManager.setFocused(undefined); onlineManager.setOnline(true); vi.useRealTimers(); vi.restoreAllMocks(); });
const rng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const WEEK = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const;
const NEXT = { kind: 'range', from: '2026-09-21', to: '2026-09-27' } as const;
const DATES = ['2026-09-15', '2026-09-16', '2026-09-22', '2026-09-24', '2026-10-05'];
type Rec = { row: any; seq: number; deleted: boolean };
function world(r: () => number) {
  let seq = 10; let pruned = 0; let n = 0;
  const tasks = new Map<string, Rec>(); const projects = new Map<string, Rec>();
  const live = (m: Map<string, Rec>) => [...m.values()].filter((x) => !x.deleted).map((x) => ({ ...x.row }));
  const pick = <T,>(a: readonly T[]): T | undefined => a[Math.floor(r() * a.length)];
  const listeners = new Set<() => void>();
  const w = {
    down: false, only: undefined as string | undefined, cut: false, slow: 1, sent: {} as Record<string, number>, liveSummaries: 0, maxSummaries: 0, epoch: 0,
    tasks: () => live(tasks), projects: () => live(projects),
    counts: () => live(projects).map((p) => { const own = live(tasks).filter((t) => t.projectId === p.id); return { ...p, totalCount: own.length, doneCount: own.filter((t) => t.status === 'done').length }; }),
    signal() { const at = 50 + r() * 200; for (const l of listeners) setTimeout(() => { if (!w.down && listeners.has(l)) l(); }, at); },
    fail(on: boolean, only?: string, cut = false) { w.down = on; w.only = only; w.cut = cut; if (on && cut) w.epoch++; if (!on) for (const l of listeners) setTimeout(() => listeners.has(l) && l(), r() * 60_000); },
    addProject(id = `p${++n}`) { const row = { id, name: `이름${++n}`, color: 'blue' }; projects.set(id, { row, seq: ++seq, deleted: false }); return row; },
    addTask(id = `t${++n}`) { const row = { id, projectId: pick(live(projects))?.id ?? null, title: `제목${++n}`, date: pick(DATES), startAt: '09:00', durationMin: 30, status: 'todo', version: 1 }; tasks.set(id, { row, seq: ++seq, deleted: false }); return row; },
    other() {
      const t = pick(live(tasks)); const p = pick(live(projects)); const k = r();
      const put = (x: any) => tasks.set(x.id, { row: { ...x, version: x.version + 1 }, seq: ++seq, deleted: false });
      if (k < 0.15) w.addTask(); else if (k < 0.3) w.addProject();
      else if (k < 0.45 && p) projects.set(p.id, { row: { ...p, name: `새이름${++n}` }, seq: ++seq, deleted: false });
      else if (k < 0.6 && p && live(projects).length > 1) { for (const x of live(tasks)) if (x.projectId === p.id) put({ ...x, projectId: null }); projects.set(p.id, { row: p, seq: ++seq, deleted: true }); }
      else if (k < 0.7 && t) put({ ...t, date: pick(DATES) });
      else if (k < 0.8 && t) put({ ...t, projectId: p?.id ?? null });
      else if (k < 0.9 && t) put({ ...t, status: t.status === 'done' ? 'todo' : 'done' });
      else if (t) tasks.set(t.id, { row: { ...t, version: t.version + 1 }, seq: ++seq, deleted: true });
      w.signal();
    },
    prune() { (w as any).onPrune?.(); pruned = seq; for (const m of [tasks, projects]) for (const [id, x] of m) if (x.deleted) m.delete(id); },
  };
  w.addProject('p1'); w.addProject(); w.addTask('t1'); w.addTask(); w.addTask(); w.addTask();
  async function call<T>(name: string, make: () => T, signal?: AbortSignal): Promise<T> {
    w.sent[name] = (w.sent[name] ?? 0) + 1; const epoch = w.epoch; const total = (20 + r() * 900) * w.slow; const at = r() * total;
    if (name === 'summaries') w.maxSummaries = Math.max(w.maxSummaries, ++w.liveSummaries);
    const bad = () => (w.down && (!w.only || w.only === name)) || !onlineManager.isOnline();
    const wait = (ms: number) => new Promise<void>((ok, no) => { const stop = () => no(signal?.reason ?? new Error('abort')); if (signal?.aborted) return stop(); const h = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms); signal?.addEventListener('abort', () => { clearTimeout(h); stop(); }, { once: true }); });
    if (name === 'summaries') setTimeout(() => { w.liveSummaries--; }, total);
    if (bad()) { await wait(5); throw new Error('503'); }
    await wait(at); if (bad()) throw new Error('503');
    const value = make(); await wait(total - at);
    if (epoch !== w.epoch || !onlineManager.isOnline()) throw new Error('끊김');
    return value;
  }
  const transport: TaskTransport = {
    snapshot: (scope, s) => call(scope.kind, () => ({ tasks: scope.kind === 'projects' ? [] : live(tasks).filter((t) => matchesScope(t, scope)), projects: live(projects), cursor: seq }), s),
    changes: ({ cursor }, s) => call('changes', () => { if (cursor < pruned) throw new SyncCursorExpiredError(); const f = (m: Map<string, Rec>) => [...m.values()].filter((x) => x.seq > cursor).map((x) => ({ ...x.row, syncSeq: x.seq, deleted: x.deleted })); return { tasks: f(tasks), projects: f(projects), cursor: seq, hasMore: false }; }, s),
    summaries: (s) => call('summaries', () => ({ projects: w.counts() }), s),
    insights: async () => EMPTY_INSIGHTS,
    update: ({ id, patch }, s) => call('update', () => { const x = tasks.get(id); if (!x || x.deleted) throw new Error('404'); const row = { ...x.row, ...patch, version: x.row.version + 1 }; tasks.set(id, { row, seq: ++seq, deleted: false }); w.signal(); return { task: { ...row } }; }, s),
    create: (input, s) => call('create', () => { const row = { ...w.addTask(input.id), ...input, status: 'todo' }; tasks.set(input.id, { row, seq, deleted: false }); w.signal(); return { task: { ...row } as any }; }, s),
    createProject: (input, s) => call('createProject', () => { const row = w.addProject(input.id); w.signal(); return { project: { ...row } as any, syncSeq: seq }; }, s),
    remove: (id, s) => call('remove', () => { const x = tasks.get(id); if (!x) throw new Error('404'); tasks.set(id, { row: { ...x.row, version: x.row.version + 1 }, seq: ++seq, deleted: true }); w.signal(); return { id }; }, s),
    subscribe: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
  } as TaskTransport;
  return { w, transport, pick };
}
const SCREENS: [string, (d: TaskServerCache) => Promise<unknown>][] = [
  ['오늘', (d) => d.preload(WEEK)], ['다른주', (d) => d.preload(NEXT)],
  ['프로젝트목록', (d) => Promise.all([d.preload({ kind: 'projects' }), d.preloadSummaries()])],
  ['프로젝트상세', (d) => d.preload({ kind: 'project', projectId: 'p1' })], ['업무상세', (d) => d.preload({ kind: 'task', id: 't1' })], ['새업무', (d) => d.preload({ kind: 'projects' })],
];
const norm = (rows: any[], keys: string[]) => JSON.stringify(rows.map((x) => keys.map((k) => x[k])).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
const T = ['id', 'projectId', 'title', 'date', 'status', 'version'], P = ['id', 'name', 'color'], S = ['id', 'name', 'totalCount', 'doneCount'];
const COUNT = Number(process.env.FUZZ ?? 1500);
const ONLY = process.env.ONLY?.split(',').map(Number);
for (const kind of (['짧게(요청 하나의 종류만)', '서버 전체', '서버 전체, 돌던 요청 끊김', '연결 끊김'] as const).filter((k) => !process.env.KIND || k === process.env.KIND))
  it(`fuzz ${kind}`, async () => {
    let stuck = 0, stale = 0, failed = 0, saves = 0, savesFailed = 0, rejectedUp = 0, maxSummaries = 0, again = 0; const why = new Map<string, number>(); const first: string[] = []; const began = performance.now(); let ran = 0;
    const note = (k: string, seed: number) => { why.set(k, (why.get(k) ?? 0) + 1); if (first.length < 6) first.push(`${k}@${seed}`); };
    for (let seed = 1; seed <= COUNT && performance.now() - began < 200_000; seed++) {
      if (ONLY && !ONLY.includes(seed)) continue; ran++; const r = rng(seed * 7919); vi.spyOn(Math, 'random').mockImplementation(rng(seed)); const { w, transport, pick } = world(r); const log: string[] = [];
      const data = createTaskServerCache('u1', transport, { realtime: true });
      for (const k of ['update', 'remove', 'create'] as const) { const f = transport[k] as any; (transport as any)[k] = async (a: any, b: any) => { trace(`→ ${k} ${a.id ?? a}`); try { const v = await f(a, b); trace(`← ${k} ${a.id ?? a} v${v?.task?.version ?? ''}`); return v; } catch (e) { trace(`x ${k} ${a.id ?? a} ${(e as Error).message}`); throw e; } }; } const release: (() => void)[] = []; function trace(m: string) { if (ONLY) out(`  ${seed} ${Date.now() % 1e7}ms ${m}`); } if (ONLY) { const sn = transport.snapshot; transport.snapshot = async (a, b) => { trace(`→ ${a.kind}`); try { const v = await sn(a, b); trace(`← ${a.kind} 커서${v.cursor} [${v.tasks.map((t) => t.id)}]`); return v; } catch (e) { trace(`x ${a.kind} ${(e as Error).message}`); throw e; } }; const ch = transport.changes; transport.changes = async (a, b) => { try { const v = await ch(a, b); trace(`← 델타 ${a.cursor}→${v.cursor} [${v.tasks.map((t) => `${t.id}${t.deleted ? '삭제' : ''}`)}]`); return v; } catch (e) { trace(`x 델타 ${a.cursor} ${(e as Error).name}`); throw e; } }; }
      const act = async () => {
        const k = r();
        if (k < 0.4) { const [name, open] = pick(SCREENS)!; log.push(name); let is = '-'; open(data).then(() => { is = 'ok'; }, () => { is = 'x'; failed++; }); void is; }
        else if (k < 0.52) { saves++; const t = pick(w.tasks()); if (t) data.commands.setTaskStatus({ taskId: t.id, status: pick(['todo', 'done'] as const)!, task: t }).catch(() => { savesFailed++; }); }
        else if (k < 0.56) { saves++; const id = `c${seed}-${Math.floor(r() * 1e6)}`; (r() < 0.5 ? data.commands.createProject({ id, name: '새', color: 'blue' }) : data.commands.createTask({ id, title: '새', projectId: null, date: '2026-09-16', startAt: '09:00', durationMin: 30 })).catch(() => { savesFailed++; }); }
        else if (k < 0.6) { saves++; const t = pick(w.tasks()); if (t) data.commands.deleteTask({ taskId: t.id }).catch(() => { savesFailed++; }); }
        else if (k < 0.8) w.other(); else if (k < 0.84) { if (process.env.PRUNE !== '0') w.prune(); }
        else if (k < 0.9) { focusManager.setFocused(false); focusManager.setFocused(true); }
        else if (k < 0.95) { const v = data.projectView().subscribeChanges(() => {}); release.push(() => v.unsubscribe()); } else release.pop()?.();
      };
      const downNow = () => { if (kind === '연결 끊김') { onlineManager.setOnline(false); w.epoch++; } else w.fail(true, kind.startsWith('짧게') ? pick(['projects', 'summaries', 'range', 'project', 'task', 'changes']) : undefined, kind.includes('끊김')); };
      const upNow = () => { if (kind === '연결 끊김') onlineManager.setOnline(true); w.fail(false); };
      const steps = 6 + Math.floor(r() * 14); let isDown = r() < 0.6; if (isDown) downNow();
      for (let i = 0; i < steps; i++) { if (r() < 0.25) { isDown = !isDown; if (isDown) downNow(); else upNow(); } await act(); trace(`행 [${[...data.tasks.values()].map((t) => `${t.id}v${t.version}`)}] 범위 ${data.dehydrate().scopes.map((x) => x.kind)} 서버 [${w.tasks().map((t) => `${t.id}v${t.version} ${t.date.slice(5)}`)}] ${log.at(-1) ?? ''}`); await go(r() < 0.06 ? 330_000 : r() < 0.5 ? r() * 300 : r() * 3000); }
      if (isDown) upNow();
      await go(r() < 0.3 ? 0 : 70_000);
      const order = [...SCREENS].sort(() => r() - 0.5); const together = r() < 0.5; const res: string[] = [];
      const openOne = ([name, open]: (typeof SCREENS)[number]) => { let is = '응답 없음'; open(data).then(() => { is = '열림'; }, (e: Error) => { is = `거절 ${e?.message?.slice(0, 40)}`; }); return () => { if (is !== '열림') res.push(`${name}:${is}`); }; };
      if (r() < 0.5) w.other();
      const checks: (() => void)[] = []; for (const x of order) { checks.push(openOne(x)); if (!together) await go(r() * 1500); }
      await go(20_000); for (const c of checks) c(); if (res.length) { const was = res.splice(0); again += 1; for (const x of order) checks.push(openOne(x)); await go(20_000); for (const c of checks.splice(order.length)) c(); void was; }
      if (res.length) { stuck++; for (const x of res) note(`안 열림 ${x}`, seed); }
      else {
        await go(70_000); let bad = false; const cmp = (name: string, a: any[], b: any[], keys: string[]) => { if (norm(a, keys) !== norm(b, keys)) { bad = true; note(`옛 값 ${name}`, seed); if (first.length < 4) first.push(`${norm(a, keys)} ≠ ${norm(b, keys)}`); } };
        cmp('프로젝트', data.projectView().toArray, w.projects(), P); cmp('집계', data.summaryView().toArray, w.counts(), S);
        for (const sc of [WEEK, NEXT, { kind: 'project', projectId: 'p1' }, { kind: 'task', id: 't1' }] as const) cmp(sc.kind, data.taskView(sc).toArray, w.tasks().filter((t) => matchesScope(t, sc)), T);
        if (bad) stale++;
      }
      maxSummaries = Math.max(maxSummaries, w.maxSummaries); for (const f of release) f(); await data.dispose(); vi.clearAllTimers(); onlineManager.setOnline(true); void rejectedUp; void log;
    }
    out(`fuzz | ${kind} | 순서 ${ran}, 도중 화면 열기 실패 ${failed}, 저장 ${saves}(실패 ${savesFailed}) | 살아난 뒤 첫 열기 실패 ${again}, 한 번 더 열어도 안 열림 ${stuck} | 열렸는데 옛 값 ${stale} | 서버가 함께 센 집계 최대 ${maxSummaries} | ${JSON.stringify([...why].sort((a, b) => b[1] - a[1]).slice(0, 8))} | ${first.join(' ;; ').slice(0, 900)} | 처리 안 한 거절 ${unhandled.length} ${String(unhandled[0] ?? '').slice(0, 120)}`);
  }, 280_000);
