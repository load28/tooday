import { appendFileSync } from 'node:fs';
import { it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { SyncCursorExpiredError } from '@/entities/task/ports';
import { createTaskServerCache } from '@/entities/task/server-cache';
const out = (s: string) => appendFileSync('/tmp/out.txt', `${s}\n`);
const WEEK = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const;
it('못 읽은 주에 델타로 들어온 업무가 지워지고 커서가 만료되면', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { transport } = createOnlineOnlyTransport(); let bad = true; let phase = 0; const other = { ...task, id: 't9' };
  transport.snapshot = async (scope) => { if (scope.kind === 'range' && bad) throw new Error('503'); return { tasks: scope.kind === 'projects' ? [] : [task], projects: [project], cursor: phase === 2 ? 9 : 1 }; };
  transport.changes = async ({ cursor }) => { if (phase === 1) return { tasks: [{ ...other, syncSeq: 5, deleted: false }], projects: [], cursor: 5, hasMore: false }; if (phase === 2 && cursor < 9) throw new SyncCursorExpiredError(); return { tasks: [], projects: [], cursor, hasMore: false }; };
  const data = createTaskServerCache('u1', transport, { realtime: false });
  await data.preload({ kind: 'projects' }); await data.preload(WEEK).catch(() => {}); phase = 1; await data.pull(); phase = 2; await data.pull(); bad = false;
  const week = await data.preload(WEEK).then(() => data.taskView(WEEK).toArray.map((t) => t.id).join(), (e) => `거절 ${e.message}`);
  await data.preload({ kind: 'project', projectId: 'p1' }); out(`stale | 서버에는 t1만 있음. 다시 연 주 [${week}], 처음 연 프로젝트 상세 [${data.taskView({ kind: 'project', projectId: 'p1' }).toArray.map((t) => t.id)}]`); await data.dispose();
});
