import { appendFileSync } from 'node:fs';
import type { TaskRangeResponse, TaskScope } from '@tooday/shared';
import { it, vi } from 'vitest';
import { createTaskCacheSession } from '@/entities/task/cache-session';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';
const out = (x: string) => appendFileSync('/tmp/out.txt', `${x}\n`);
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
const board = { kind: 'project', projectId: 'p1' } as const satisfies TaskScope;
type C = { kind: string; aborted: boolean; ok(x?: Partial<TaskRangeResponse>): void; no(): void };
function hand() {
  const { transport } = createOnlineOnlyTransport(); const calls: C[] = [];
  transport.snapshot = (scope, sig) => new Promise((ok, no) => { calls.push({ kind: scope.kind, aborted: sig.aborted, ok: (x) => ok({ tasks: scope.kind === 'projects' ? [] : [task], projects: [project], cursor: 1, ...x }), no: () => no(new Error('503')) }); if (sig.aborted) no(sig.reason); sig.addEventListener('abort', () => no(sig.reason)); });
  return { transport, calls };
}
const flush = () => new Promise((r) => setTimeout(r, 5));
const how = (p: Promise<unknown>) => { const x = { s: '대기' }; void p.then(() => { x.s = '열림'; }, (e) => { x.s = `오류 ${String(e).slice(0, 60)}`; }); return x; };
const st = (d: TaskServerCache) => `projects=${d.projects.status} err=${String((d.projects as { health?: { error?: unknown } }).health?.error ?? null)} view=${d.projectView().status} 개수=${d.projects.size}`;
const kinds = (c: C[]) => c.map((x) => x.kind + (x.aborted ? '(끊긴 뒤)' : '')).join(' ');
it('probe', async () => {
  const rej: string[] = []; process.on('unhandledRejection', (e) => rej.push(String(e)));
  { const { transport, calls } = hand(); const d = createTaskServerCache('u1', transport); const a = how(d.preload(week)), b = how(d.preload({ kind: 'projects' })); await flush();
    calls.find((c) => c.kind === 'projects')?.no(); await flush(); const mid = st(d); const mb = b.s; calls.find((c) => c.kind === 'range')?.ok(); await flush(); const z = kinds(calls), zs = st(d); for (const c of calls) c.ok(); await flush(); out(`A0 범위만 답했을 때 [${zs}] 요청 ${z}`);
    out(`A 프로젝트 요청이 실패한 뒤 범위가 옴: 실패 직후 [${mid}] 목록 ${mb} → 오늘 ${a.s} [${st(d)}] 요청 ${kinds(calls)}`);
    const n = calls.length; const again = how(d.preload({ kind: 'projects' })); await flush(); for (const c of calls.slice(n)) c.ok(); await flush(); out(`A2 다시 목록 ${again.s} [${st(d)}] 요청 ${kinds(calls)}`);
    const e = how(d.commands.createProject({ id: 'p9', name: '새', color: 'blue' } as never)); await flush(); out(`A3 만들기 ${e.s} [${st(d)}]`); await d.dispose(); }
  { const { transport, calls } = hand(); const d = createTaskServerCache('u1', transport); const a = how(d.preload(week)); await flush(); const n = calls.length; await d.dispose(); await flush(); out(`B 첫 화면 도중 로그아웃: 오늘 ${a.s}, 그 뒤 요청 ${kinds(calls.slice(n)) || '없음'}`); }
  { const { transport, calls } = hand(); const two = hand(); const s = createTaskCacheSession((u) => (u === 'u1' ? transport : two.transport), true); const a = how(s.get('u1').preload(week)); await flush(); const n = calls.length; const b = how(s.get('u2').preload(week)); await flush(); calls[0]?.ok({ projects: [{ ...project, id: 'u1p' }] }); for (const c of two.calls) c.ok({ projects: [{ ...project, id: 'u2p' }] }); await flush(); out(`C 계정 바꾸기: 앞 ${a.s}, 뒤 ${b.s}, 앞 계정의 새 요청 ${kinds(calls.slice(n)) || '없음'}, 뒤 요청 ${kinds(two.calls)}, 보이는 것 ${[...s.get('u2').projects.keys()]}`); await s.clear(); }
  for (const fail of [false, true]) { const { transport, calls } = hand(); const d = createTaskServerCache('u1', transport, { realtime: false }); const a = how(d.preload(week)); await flush(); for (const c of [...calls]) fail ? c.no() : c.ok({ cursor: 7 }); await flush(); const n = kinds(calls); if (!fail) { const h = structuredClone(d.dehydrate()); const cl = hand(); const c = createTaskServerCache('u1', cl.transport, { initial: h }); const v = c.taskView(week).status, p = c.projectView().status; const b = how(c.preload(week)); await flush(); out(`D SSR ${a.s} 요청 ${n} | 이어받기: 범위 ${h.scopes.map((x) => x.kind)} 커서 ${h.cursor} 프로젝트 ${h.projects.length}, 첫 렌더 ${v}/${p}, 다시 열기 ${b.s}, 브라우저 요청 ${kinds(cl.calls) || '없음'}`); await c.dispose(); } else { await d.dispose(); await flush(); out(`D2 SSR 실패 ${a.s} 요청 ${n} → 정리 뒤 ${kinds(calls)}`); } }
  { const { transport, calls } = hand(); const d = createTaskServerCache('u1', transport); const a = how(d.preload(week)); await flush(); for (const c of calls.splice(0)) c.no(); await flush(); const x = kinds(calls), s1 = st(d); const b = how(d.preload(week)); await flush(); const y = kinds(calls); for (const c of calls) c.ok(); await flush(); out(`E 범위 실패 ${a.s}, 이어진 요청 ${x || '없음'} [${s1}], 바로 다시 열기 요청 ${y} → ${b.s} [${st(d)}]`); await d.dispose(); }
  { const { transport, calls } = hand(); let save: (() => void) | undefined; transport.update = ({ patch }) => new Promise((ok) => { save = () => ok({ task: { ...task, ...patch, version: 2 } }); }); const d = createTaskServerCache('u1', transport); const a = how(d.preload(week)); await flush(); for (const c of calls) c.ok(); await flush(); const w = how(d.commands.setTaskStatus({ taskId: 't1', status: 'done' })); await flush(); const n = calls.length; const b = how(d.preload(board)), l = how(d.preload({ kind: 'projects' })); await flush(); for (const c of calls.slice(n)) c.ok(); await flush(); out(`F 저장이 멈춘 동안: 오늘 ${a.s}, 저장 ${w.s}, 다른 업무 화면 ${b.s}, 목록 ${l.s}, 요청 ${kinds(calls)}`); save?.(); await flush(); out(`F2 풀린 뒤 ${b.s} ${w.s}`); await d.dispose(); }
  { const { transport, calls } = hand(); const d = createTaskServerCache('u1', transport); const a = how(d.preload(week)); await flush(); const v = d.projectView().subscribeChanges(() => {}); await flush(); const l = how(d.preload({ kind: 'projects' })); await flush(); calls.filter((c) => c.kind === 'projects').forEach((c) => c.ok()); await flush(); out(`G 범위가 멈춘 동안 목록 ${l.s}, 오늘 ${a.s}, 요청 ${kinds(calls)}`); v.unsubscribe(); await d.dispose(); }
  { const { transport, calls } = hand(); const d = createTaskServerCache('u1', transport); const a = how(d.preload(week)), b = how(d.preload(board)); await flush(); calls.find((c) => c.kind === 'project')?.ok(); calls.filter((c) => c.kind === 'projects').forEach((c) => c.ok()); await flush(); out(`H 오늘이 멈추고 상세만 옴: 상세 ${b.s}, 오늘 ${a.s}, 요청 ${kinds(calls)}`); await d.dispose(); }
  out(`rejected ${rej.length} ${rej.slice(0, 3)}`);
}, 30_000);
