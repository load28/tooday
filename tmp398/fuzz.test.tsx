// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Task, TaskPatch } from '@tooday/shared';
import { Suspense } from 'react';
import { expect, it, vi } from 'vitest';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { createOnlineOnlyTransport, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
import { TaskDetailSheetStoreProvider } from '@/features/tasks/detail-sheet-store';
import { TaskDetailScreen as Main } from '@/features/tasks/main';
import { TaskDetailScreen as Next } from '@/features/tasks/task-detail-screen';
import { getDictionary, I18nProvider } from '@/shared/i18n';
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn(), useRouter: () => ({ history: { back: vi.fn() }, state: { isLoading: false } }) }));
const t = getDictionary('ko');
const tick = () => new Promise((r) => setTimeout(r));
const settled = async () => { await tick(); await tick(); };
type Op = 'focus' | 'typeA' | 'typeB' | 'revert' | 'blank' | 'esc' | 'blur' | 'ok' | 'fail' | 'theirs' | 'gone';
async function play(Screen: typeof Main, ops: Op[], end: 'unmount' | 'blur+unmount' | 'blur,unmount', lastAnswers: number) {
  let asked = 0, queued = 0, failedQueued = 0; const flags: boolean[] = [];
  let row: Task | null = task; let cursor = 1; const patches: TaskPatch[] = []; const answers: ((ok: boolean) => void)[] = []; let maxOpen = 0; let late: unknown = null;
  const { transport } = createOnlineOnlyTransport();
  transport.snapshot = async () => ({ tasks: row ? [row] : [], projects: [], cursor });
  transport.update = async ({ patch }) => { patches.push(patch); const wasQueued = flags.shift(); const ok = await new Promise<boolean>((r) => { answers.push(r); maxOpen = Math.max(maxOpen, answers.length); }); if (!ok && wasQueued) failedQueued += 1; if (!ok || !row) throw new Error('no'); cursor += 1; row = { ...row, ...patch, version: cursor }; return { task: row }; };
  transport.changes = async () => ({ tasks: [{ ...(row ?? { ...task, version: cursor }), syncSeq: cursor, deleted: row === null }], projects: [], cursor, hasMore: false });
  const cache = createTaskServerCache('u1', transport, { realtime: false });
  const real = cache.tasks.update.bind(cache.tasks) as (...x: unknown[]) => unknown;
  Object.assign(cache.tasks, { update: (...x: unknown[]) => { asked += 1; if (answers.length > 0) queued += 1; flags.push(answers.length > 0); return real(...x); } });
  const onReject = (e: unknown) => { late = e; }; process.on('unhandledRejection', onReject);
  render(<I18nProvider value={{ locale: 'ko', dictionary: t }}><TaskServerCacheProvider cache={cache}><TaskDetailSheetStoreProvider><Suspense fallback={null}><Screen taskId={task.id} /></Suspense></TaskDetailSheetStoreProvider></TaskServerCacheProvider></I18nProvider>);
  await act(settled);
  const field = () => screen.queryByRole<HTMLInputElement>('textbox', { name: t.taskDetail.title });
  const type = (v: string) => { const f = field(); if (!f) return; f.focus(); fireEvent.change(f, { target: { value: v } }); };
  for (const op of ops) await act(async () => {
    if (op === 'focus') field()?.focus(); if (op === 'typeA') type('A'); if (op === 'typeB') type('B '); if (op === 'revert') type(task.title); if (op === 'blank') type(' ');
    if (op === 'esc') { const f = field(); if (f) fireEvent.keyDown(f, { key: 'Escape' }); }
    if (op === 'blur') field()?.blur(); if (op === 'ok') answers.shift()?.(true); if (op === 'fail') answers.shift()?.(false);
    if (op === 'theirs' && row) { cursor += 1; row = { ...row, title: `남${cursor}`, version: cursor }; await cache.pull(); }
    if (op === 'gone' && row) { cursor += 1; row = null; await cache.pull(); }
    await settled();
  });
  const before = patches.length; const open = answers.length;
  if (end === 'blur+unmount') await act(async () => { const f = field(); f?.focus(); f?.blur(); await settled(); });
  if (end === 'blur,unmount') act(() => { const f = field(); f?.focus(); f?.blur(); });
  cleanup(); await settled();
  for (let k = 0; answers.length; k += 1) { answers.shift()?.(((lastAnswers >> k) & 1) === 0); await settled(); }
  const held = cache.tasks.get(task.id)?.title ?? null; await cache.dispose(); process.off('unhandledRejection', onReject);
  return { held, sent: patches.map((p) => p.title), row: (row as Task | null)?.title ?? null, atLeave: patches.length - before, open, maxOpen, asked, queued, failedQueued, dropped: asked - patches.length, late: late ? String(late) : null };
}
it('fuzz', async () => {
  let s = Number(process.env.SEED ?? 1) * 7919; const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const bag: Op[] = ['focus', 'typeA', 'typeA', 'typeB', 'typeB', 'revert', 'blank', 'esc', 'blur', 'blur', 'blur', 'blur', 'ok', 'fail', 'fail', 'theirs', ...(process.env.GONE ? (['gone'] as Op[]) : [])];
  const N = Number(process.env.N ?? 300); let diff = 0, leaves = 0, overlap = 0, savingAtLeave = 0, lost = 0, late = 0, queuedRuns = 0, failedQ = 0, failLeave = 0, dropped = 0; const shown: string[] = [];
  for (let i = 0; i < N; i += 1) {
    const ops = Array.from({ length: 3 + Math.floor(rnd() * 9) }, () => bag[Math.floor(rnd() * bag.length)]!);
    const la = Math.floor(rnd() * 8); const oracle = await play(Main, ops, 'blur+unmount', la); const main = await play(Main, ops, 'unmount', la); const next = await play(Next, ops, 'unmount', la); const twice = await play(Next, ops, 'blur,unmount', la); if (next.queued) queuedRuns += 1; if (next.failedQueued) failedQ += 1; if (next.dropped) dropped += 1; if (la && next.atLeave) failLeave += 1;
    if (next.atLeave) leaves += 1; if (next.maxOpen > 1) overlap += 1; if (next.open) savingAtLeave += 1; if (JSON.stringify(main.sent) !== JSON.stringify(next.sent)) lost += 1; if (next.late || twice.late) late += 1;
    const same = (a: typeof next, b: typeof next) => JSON.stringify([a.sent, a.row, a.held]) === JSON.stringify([b.sent, b.row, b.held]);
    if (!same(oracle, next) || !same(oracle, twice)) { diff += 1; if (shown.length < 4) shown.push(`${ops.join(',')} | 기준 ${JSON.stringify(oracle)} | 새 ${JSON.stringify(next)} | 칸을 나간 바로 뒤 떠남 ${JSON.stringify(twice)}`); }
  }
  console.log(`M|차례 ${N}: 기준(main에서 칸을 나간 뒤 떠남)과 다름 ${diff}, 떠날 때 보냄 ${leaves}, main이 잃던 것 ${lost}, 앞 저장이 끝나기 전에 또 저장 ${queuedRuns}(그 저장도 실패 ${failedQ}, 앞 실패로 안 보내짐 ${dropped}), 떠난 뒤 답에 실패가 섞임 ${failLeave}, 저장 중에 떠남 ${savingAtLeave}, 처리 안 된 거절 ${late}`); for (const x of shown) console.log('M|', x);
  expect(N).toBeGreaterThan(0);
}, 170_000);
