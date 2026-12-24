import { appendFileSync } from 'node:fs';
import type { SyncChangesResponse, Task, TaskChange, TaskRangeResponse, TaskScope } from '@tooday/shared';
import { it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { SyncCursorExpiredError } from '@/entities/task/ports';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';

const out = (l: string) => appendFileSync(process.env.OUT ?? '/tmp/o', `## ${l}\n`);
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
const board = { kind: 'project', projectId: 'p1' } as const satisfies TaskScope;
const views = [week, board];
const nameOf = (s: TaskScope) => (s.kind === 'range' ? 'week' : 'board');
type Ev = 't1 고침' | 't1 옮김' | 't1 지움' | 't3 고침' | 't3 옮김' | 't3 지움' | '만료' | '만들기' | '내가 t3 지움' | '떠남';
const EVENTS: Ev[] = ['t1 고침', 't1 옮김', 't1 지움', 't3 고침', 't3 옮김', 't3 지움', '만료', '만들기', '내가 t3 지움', '떠남'];
type Token = 'E' | '연다' | '열린 답' | '둘째' | '둘째 답' | '첫 답' | '델타 답';
type End = '성공' | '실패' | '저장됐지만 답을 잃음';
const strip = ({ syncSeq: _s, deleted: _d, ...t }: TaskChange): Task => t;
const text = (t: Task) => `${t.id}|${t.title}|${t.date}|${t.projectId}|${t.status}|${t.version}`;
const defer = <T,>() => Promise.withResolvers<T>();
const lastT1 = new Map<string, string>();
const flush = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

export interface Case { order: Token[]; event: Ev; second: 't1' | 't2'; end1: End; end2: End }

async function run({ order, event, second, end1, end2 }: Case) {
  const bad = { back: [] as string[], vanish: [] as string[], revive: [] as string[], late: [] as string[], mask: [] as string[], end: [] as string[] };
  const { transport } = createOnlineOnlyTransport();
  let at = 4, pruned = 0;
  let signal = () => {};
  const rows = new Map<string, TaskChange>(['t1', 't2', 't3', 'far'].map((id, i) => [id, { ...task, id, syncSeq: i + 1, deleted: false, ...(id === 'far' ? { date: '2026-08-01' } : {}) }]));
  const touchedAt = new Map<string, number>(); let clock = 0;
  const live = () => [...rows.values()].filter((r) => !r.deleted);
  const write = (id: string, p: Partial<TaskChange>) => {
    const r = rows.get(id);
    if (!r || r.deleted) return undefined;
    const next = { ...r, ...p, version: r.version + 1, syncSeq: ++at };
    rows.set(id, next); touchedAt.set(id, clock); signal();
    return strip(structuredClone(next));
  };
  const known = new Map<string, Task | null>();
  const learn = (id: string, t: Task | null, version: number) => { const k = seenVersion.get(id) ?? 0; if (version >= k) { known.set(id, t); seenVersion.set(id, version); } };
  const seenVersion = new Map<string, number>();
  let openGate: PromiseWithResolvers<void> | undefined, gateOpen = false;
  transport.snapshot = async (s) => {
    const v: TaskRangeResponse = structuredClone({ tasks: live().filter((t) => matchesScope(t, s)).map(strip), projects: [project], cursor: at });
    if (s.kind === 'project' && gateOpen && !openGate) { openGate = defer<void>(); await openGate.promise; }
    for (const t of v.tasks) learn(t.id, t, t.version);
    return v;
  };
  let deltaGate: PromiseWithResolvers<void> | undefined = defer<void>(); let gateDelta = false;
  transport.changes = async ({ cursor }) => {
    const expired = cursor < pruned;
    const v: SyncChangesResponse = structuredClone({ tasks: [...rows.values()].filter((r) => r.syncSeq > cursor), projects: [], cursor: at, hasMore: false });
    if (gateDelta && deltaGate) await deltaGate.promise;
    if (expired) throw new SyncCursorExpiredError();
    for (const c of v.tasks) learn(c.id, c.deleted ? null : strip(c), c.version);
    return v;
  };
  const answers: { go(end: End): void }[] = []; const early: (End | undefined)[] = [];
  transport.update = ({ id, patch }) => new Promise((ok, no) => {
    const n = answers.length;
    const go = (end: End) => {
      const t = end === '실패' ? undefined : write(id, patch);
      if (t && end === '성공') { learn(id, t, t.version); ok({ task: t }); } else no(new Error('x'));
    };
    answers.push({ go }); const e = early[n]; if (e) go(e);
  });
  transport.create = async (i) => { const t = { ...task, ...i, version: 1 }; rows.set(i.id, { ...t, syncSeq: ++at, deleted: false }); touchedAt.set(i.id, clock); signal(); learn(i.id, t, 1); return { task: structuredClone(t) }; };
  transport.remove = async (id) => { if (!write(id, { deleted: true })) throw new Error('없음'); learn(id, null, Number.POSITIVE_INFINITY); return { id }; };
  transport.subscribe = (cb) => { signal = () => { void Promise.resolve().then(cb); }; return () => { signal = () => {}; }; };
  const data = createTaskServerCache('u1', transport);
  const busy = new Map<string, number>(); const recent = new Set<string>();
  const act = (id: string, p: Promise<unknown>) => { busy.set(id, (busy.get(id) ?? 0) + 1); return p.then(() => '성공', () => '실패').then((r) => { busy.set(id, (busy.get(id) ?? 1) - 1); recent.add(id); return r; }); };
  const open = new Map<string, () => void>();
  const shownBefore = new Map<string, Map<string, { v: number; at: number }>>(); const goneAt = new Map<string, number>(); const top = new Map<string, number>();
  let where = '처음'; let firstBusy = false;
  const inScope = (id: string, s: TaskScope) => { const r = rows.get(id); return r !== undefined && !r.deleted && matchesScope(strip(r), s); };
  const look = (s: typeof week | typeof board, emission: boolean) => {
    const k = nameOf(s); const now = new Map(([...data.taskView(s).values()] as Task[]).map((t) => [t.id, t]));
    const before = shownBefore.get(k) ?? new Map<string, { v: number; at: number }>();
    for (const [id] of before) if (!now.has(id) && !busy.get(id) && !recent.has(id) && inScope(id, s)) bad.vanish.push(`${where}${emission ? ' 알림' : ''} ${id}@${k}`);
    if (firstBusy && k === 'week' && now.get('t1')?.status !== 'done') bad.mask.push(`${where}${emission ? ' 알림' : ''} ${now.get('t1')?.status ?? '없음'}`);
    for (const [id, t] of now) {
      if (busy.get(id)) continue;
      if (t.version < (top.get(id) ?? 0)) bad.back.push(`${where} ${id} ${top.get(id)}>${t.version}`);
      if (goneAt.has(id) && (rows.get(id)?.deleted ?? true)) bad.revive.push(`${where} ${id}@${k}`);
      top.set(id, Math.max(top.get(id) ?? 0, t.version));
    }
    for (const [id] of before) if (!now.has(id) && (rows.get(id)?.deleted ?? true)) goneAt.set(id, clock);
    if (process.env.ONE && where === '열린 답') out(`${process.env.ARM} ${k} ${emission ? '알림' : '화면'} ${now.has('t1') ? text(now.get('t1') as Task) : 't1 없음'}`);
    if (process.env.ONE && where !== '열린 답') lastT1.set(k, now.has('t1') ? text(now.get('t1') as Task) : 't1 없음');
    shownBefore.set(k, new Map([...now].map(([id, t]) => [id, { v: t.version, at: clock }])));
  };
  const show = (s: typeof week | typeof board) => { const sub = data.taskView(s).subscribeChanges(() => look(s, true)); open.set(nameOf(s), () => sub.unsubscribe()); look(s, false); };
  await data.preload(week); show(week); await flush();
  if (process.env.NOSAVE) { order = order.filter((t) => !['첫 답', '둘째', '둘째 답'].includes(t)); }
  if (process.env.NOSECOND) order = order.filter((t) => t !== '둘째' && t !== '둘째 답');
  const p1 = process.env.NOSAVE ? Promise.resolve('실패') : act('t1', data.commands.setTaskStatus({ taskId: 't1', status: 'done' })); firstBusy = !process.env.NOSAVE; await flush();
  gateDelta = true;
  let p2: Promise<string> | undefined; const others: Promise<unknown>[] = []; let opened = ''; let resyncing = false;
  for (const token of order) {
    clock++; where = `${token === 'E' ? event : token}`;
    if (token === '첫 답') { firstBusy = false; answers[0]?.go(end1); }
    if (token === '둘째') p2 = act(second, data.commands.renameTask({ taskId: second, title: '둘째' }));
    if (token === '둘째 답') { if (answers[1]) answers[1].go(end2); else early[1] = end2; }
    if (token === '연다') { gateOpen = true; void data.preload(board).then(() => { opened = '열림'; show(board); }, () => { opened = '오류'; }); }
    if (token === '열린 답') { gateOpen = false; openGate?.resolve(); openGate = undefined; }
    if (token === '델타 답') { gateDelta = false; deltaGate?.resolve(); deltaGate = undefined; }
    if (token === 'E') {
      if (event === 't1 고침') write('t1', { title: '바뀜' });
      if (event === 't1 옮김') write('t1', { date: '2026-08-02', projectId: 'p2' });
      if (event === 't1 지움') write('t1', { deleted: true });
      if (event === 't3 고침') write('t3', { title: '셋 바뀜' });
      if (event === 't3 옮김') write('t3', { projectId: 'p2' });
      if (event === 't3 지움') write('t3', { deleted: true });
      if (event === '만료') { resyncing = true; const keep = signal; signal = () => {}; write('t3', { deleted: true }); pruned = ++at; rows.delete('t3'); signal = keep; void data.pull().catch(() => {}); }
      if (event === '만들기') others.push(act('n', data.commands.createTask({ id: 'n', title: '새', projectId: 'p1', date: task.date, startAt: '10:00', durationMin: 30 })));
      if (event === '내가 t3 지움') others.push(act('t3', data.commands.deleteTask({ taskId: 't3' })));
      if (event === '떠남') { open.get('week')?.(); open.delete('week'); shownBefore.delete('week'); }
    }
    await flush();
    for (const s of views) if (open.has(nameOf(s))) look(s, false);
    recent.clear();
    if (!resyncing) for (const s of views) {
      if (!open.has(nameOf(s))) continue;
      const now = new Map(([...data.taskView(s).values()] as Task[]).map((t) => [t.id, t]));
      for (const [id, t] of known) {
        if (busy.get(id)) continue; const got = now.get(id);
        if (t && matchesScope(t, s) ? !got || got.version < t.version : got && got.version <= (seenVersion.get(id) ?? 0)) bad.late.push(`${where} ${id}@${nameOf(s)} 받은 ${t ? text(t) : '삭제'} 화면 ${got ? text(got) : '없음'}`);
      }
    }
  }
  await flush(5); await flush(40_000);
  const ends = await Promise.race([Promise.all([p1, p2, ...others]), flush(100).then(() => flush(100)).then(() => '안 끝남')]);
  if (ends === '안 끝남') bad.end.push('안 끝난 일');
  else if (process.env.NOSAVE) {} else if (ends[0] !== (end1 === '성공' && event !== 't1 지움' ? '성공' : ends[0]) || (end1 !== '성공' && ends[0] !== '실패')) bad.end.push(`첫 저장 ${ends[0]}`);
  if (opened !== '열림') bad.end.push(`화면 ${opened || '안 열림'}`);
  if (!open.has('week')) { await data.preload(week).catch(() => bad.end.push('다시 안 열림')); }
  await data.pull().catch(() => bad.end.push('당기기 실패')); await flush(5);
  for (const s of views) {
    const want = live().filter((t) => matchesScope(t, s)).map((t) => text(strip(t))).sort().join(); const got = ([...data.taskView(s).values()] as Task[]).map(text).sort().join();
    if (want !== got) bad.end.push(`${nameOf(s)} 서버 ${want} 화면 ${got}`);
    if (data.taskView(s).status !== 'ready') bad.end.push(`${nameOf(s)} 상태 ${data.taskView(s).status}`);
  }
  for (const stop of open.values()) stop(); await data.dispose();
  return bad;
}
function orders(): Token[][] {
  const all: Token[] = ['E', '연다', '열린 답', '둘째', '둘째 답', '첫 답', '델타 답']; const res: Token[][] = [];
  const grow = (s: Token[]) => { if (s.length === all.length) { res.push(s); return; } for (const t of all) { if (s.includes(t) || (t === '열린 답' && !s.includes('연다')) || (t === '둘째 답' && !s.includes('둘째'))) continue; grow([...s, t]); } };
  grow([]); return res;
}
it('섞은 순서', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
  const [k, n] = (process.env.SHARD ?? '0/1').split('/').map(Number) as [number, number];
  const total: Record<string, number> = { n: 0 }; const ex: string[] = []; const per = new Map<string, number>(); let i = 0; const from = performance.now();
  for (const event of EVENTS) for (const order of orders()) { if (process.env.ONLYEV && event !== process.env.ONLYEV) { i += 12; continue; } for (const second of ['t1', 't2'] as const) for (const end1 of ['성공', '실패', '저장됐지만 답을 잃음'] as const) for (const end2 of ['성공', '실패'] as const) {
    if (process.env.NOSAVE && (second !== 't1' || end1 !== '실패' || end2 !== '실패' || order.slice(-3).join() !== '둘째,둘째 답,첫 답')) { i++; continue; }
    if (process.env.ONE && !process.env.ONE.split(',').includes(String(i))) { i++; continue; }
    if (process.env.ONE) out(`${process.env.ARM} #${i} ${order.join('>')}`);
    if (process.env.NOSECOND && (event !== 't1 옮김' || second !== 't1' || end2 !== '실패' || order.slice(-2).join() !== '둘째,둘째 답')) { i++; continue; }
    if (i++ % n !== k) continue; if (process.env.THIN && (i * 7919) % Number(process.env.THIN) >= n) continue;
    const r = await run({ order, event, second, end1, end2 }); total.n = (total.n ?? 0) + 1;
    for (const [what, list] of Object.entries(r)) if (list.length) { total[what] = (total[what] ?? 0) + 1; appendFileSync(process.env.LIST ?? '/tmp/list', `${what}\t${i - 1}\t${event}\t${order.join('>')}\t${second}\t${end1}/${end2}\t${list.slice(0, 3).join(' ; ')}\n`); const key = `${what} ${event}`; per.set(key, (per.get(key) ?? 0) + 1); if ((per.get(key) ?? 0) <= 1 && ex.length < 25) ex.push(`${what} | ${event} | ${order.join('>')} | 둘째 ${second} | ${end1}/${end2} | ${list.slice(0, 2).join(' ; ')}`.slice(0, 600)); }
  }
  }
  out(`${JSON.stringify(total)} ${from}`); out(JSON.stringify(Object.fromEntries(per))); for (const e of ex) out(e);
}, 1_200_000);
