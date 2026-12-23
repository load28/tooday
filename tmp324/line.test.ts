import { appendFileSync } from 'node:fs';
import type { TaskScope } from '@tooday/shared';
import { it, vi } from 'vitest';
import { createUserTurns } from '../../../../bff/src/platform/user-turns';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
/** 실제 BFF의 차례 줄(createUserTurns, 둘, 10초)을 그대로 지나게 한다. */
const out = (line: string) => appendFileSync(process.env.OUT ?? '/tmp/ln.txt', `${line}\n`);
const nap = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
const W = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
const P = (projectId: string) => ({ kind: 'project', projectId }) as const satisfies TaskScope;
it('줄', async () => {
  vi.useFakeTimers(); process.on('unhandledRejection', () => {});
  for (const ms of [300, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 6000, 9000, 11000]) {
    const said: string[] = [];
    for (const [name, tabs, screens] of [['탭 하나 첫 화면', 1, 1], ['탭 하나, 1초마다 화면 넷', 1, 4], ['탭 둘 첫 화면', 2, 1], ['탭 셋', 3, 1], ['탭 다섯', 5, 1]] as const) {
      const turns = createUserTurns({ concurrency: 2, maxWaitMs: 10_000 }); const refused: string[] = []; let slow = ms;
      const read = async <T,>(what: string, sig: AbortSignal, v: T): Promise<T> => { const gone = new Promise<never>((_, no) => { sig.addEventListener('abort', () => no(sig.reason), { once: true }); setTimeout(() => no(new Error('30초')), 30_000); }); gone.catch(() => {}); return Promise.race([gone, (async () => { await nap(50); try { await turns.run('u', () => nap(slow), sig); } catch (e) { refused.push(what); throw e; } await nap(50); return v; })()]); };
      const all = Array.from({ length: tabs }, () => { const { transport } = createOnlineOnlyTransport(); transport.snapshot = (s, sig) => read(s.kind, sig, { tasks: [task], projects: [project], cursor: 1 }); transport.changes = (_c, sig) => read('delta', sig, { tasks: [], projects: [], cursor: 1, hasMore: false }); transport.summaries = (sig) => read('집계', sig, { projects: [] }); return createTaskServerCache('u', transport); });
      const t0 = Date.now(); const times: string[] = [];
      const targets: TaskScope[] = [W, P('p1'), { kind: 'task', id: 't1' }, P('p2')];
      const go = all.flatMap((data) => targets.slice(0, screens).map(async (scope, i) => { await nap(i * 1000); const at = Date.now(); try { await data.preload(scope); times.push(`${Math.round((Date.now() - at) / 100) / 10}`); } catch (e) { times.push(`오류@${Math.round((Date.now() - at) / 100) / 10}`); } }));
      let done = false; void Promise.all(go).then(() => { done = true; }); while (!done) await vi.advanceTimersByTimeAsync(50);
      await vi.advanceTimersByTimeAsync(60_000); slow = 5; let healed = 0; for (const data of all) for (const scope of targets.slice(0, screens)) { let ok = false; void data.preload(scope).then(() => { ok = true; }, () => {}); await vi.advanceTimersByTimeAsync(500); if (ok) healed += 1; }
      said.push(`${name}: [${times.join(' ')}] 503 ${refused.length}${refused.length ? `(${refused.join()})` : ''} 다시 열면 ${healed}/${tabs * screens}`);
      void t0; for (const data of all) await data.dispose(); await vi.advanceTimersByTimeAsync(60_000);
    }
    out(`조회 ${ms}ms | ${said.join(' | ')}`);
  }
}, 300_000);
