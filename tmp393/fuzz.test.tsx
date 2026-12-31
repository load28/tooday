// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { it, vi } from 'vitest';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { createOnlineOnlyTransport, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
import { TaskDetailSheetStoreProvider } from '@/features/tasks/detail-sheet-store';
import { getDictionary, I18nProvider } from '@/shared/i18n';
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn(), useRouter: () => ({ history: { back: vi.fn() }, state: { isLoading: false } }) }));
const t = getDictionary('ko');
const tick = () => new Promise((r) => setTimeout(r));
async function run(Screen: any, steps: string[]) {
  let saved = task; const log: string[] = []; const answers: ((ok: boolean) => void)[] = [];
  const save = (p: any) => { saved = { ...saved, ...p, version: saved.version + 1 }; };
  const { transport } = createOnlineOnlyTransport();
  let pulls = 0;
  transport.update = async ({ patch }) => { log.push(`보냄:${patch.title}`); await new Promise<void>((ok, no) => answers.push((y) => (y ? ok() : no(new Error('x'))))); save(patch); return { task: saved }; };
  transport.changes = async () => { pulls += 1; return { tasks: [{ ...saved, syncSeq: saved.version, deleted: false }], projects: [], cursor: saved.version, hasMore: false }; };
  const cache = createTaskServerCache('u1', transport, { realtime: false });
  render(<I18nProvider value={{ locale: 'ko', dictionary: t }}><TaskServerCacheProvider cache={cache}><TaskDetailSheetStoreProvider><Suspense fallback={null}><Screen taskId={task.id} /></Suspense></TaskDetailSheetStoreProvider></TaskServerCacheProvider></I18nProvider>);
  while (!document.querySelector('input[aria-label]')) await act(tick);
  const field = () => document.querySelector<HTMLInputElement>('input[aria-label]')!;
  for (const s of steps) {
    const on = document.activeElement === field();
    await act(async () => {
      if (s === 'focus') field().focus();
      else if (s === 'blur') field().blur();
      else if (s === 'esc') { if (on) fireEvent.keyDown(field(), { key: 'Escape' }); }
      else if (s === 'ok' || s === 'fail') answers.shift()?.(s === 'ok');
      else if (s.startsWith('남:')) { save({ title: s.slice(2) }); await cache.pull(); }
      else if (on) fireEvent.change(field(), { target: { value: s } });
      await tick(); await tick();
    });
    log.push(`${field().value}${screen.queryByText(t.common.error.unexpected) ? ' 오류' : ''}`);
  }
  await act(async () => { while (answers.length) { answers.shift()?.(true); await tick(); await tick(); } });
  log.push(`끝:${saved.title}`);
  cleanup(); await cache.dispose();
  return { sent: log.filter((l) => l.startsWith('보냄') || l.startsWith('끝')), log, pulls };
}
const [A, B] = (process.env.PAIR ?? 'main,mine').split(',');
it('fuzz', async () => {
  const a = (await import(`./${A}.tsx`)).TaskDetailScreen, b = (await import(`./${B}.tsx`)).TaskDetailScreen;
  let seed = Number(process.env.SEED ?? 7) * 7919; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const all = ['focus', 'blur', 'focus', 'blur', 'esc', 'ok', 'fail', 'A', 'B', '회의', 'A', '회의', '남:T', '남:A', '남:회의'];
  let n = 0, sentDiff = 0, seenDiff = 0, pullDiff = 0; const shown: { len: number; line: string }[] = [], shownSeen: { len: number; line: string }[] = [];
  const N = Number(process.env.N ?? 600);
  for (let i = 0; i < N; i += 1) {
    const steps = ['focus', ...Array.from({ length: 3 + rnd(9) }, () => all[rnd(all.length)]!), 'blur'];
    const x = await run(a, steps), y = await run(b, steps); n += 1;
    if (x.sent.join() !== y.sent.join()) { sentDiff += 1; { const left = [...x.sent.slice(0, -1)]; for (const e of y.sent.slice(0, -1)) { const i = left.indexOf(e); if (i < 0) console.log('M|!! 새로 보냄', steps.join(' ')); else left.splice(i, 1); } } shown.push({ len: steps.length, line: `${steps.join(' ')} | ${A} ${x.sent.join(' ')} | ${B} ${y.sent.join(' ')}` }); }
    else if (x.log.join() !== y.log.join()) { seenDiff += 1; shownSeen.push({ len: steps.length, line: `${steps.join(' ')} | ${A} ${x.log.join(',')} | ${B} ${y.log.join(',')}` }); }
    if (x.pulls !== y.pulls) pullDiff += 1;
  }
  console.log(`M|씨앗 ${process.env.SEED} ${A} 대 ${B}: ${n}개 중 보낸 것이 다름 ${sentDiff}, 보이는 것만 다름 ${seenDiff}, 당긴 횟수 다름 ${pullDiff}`);
  for (const l of [shown, shownSeen]) for (const { line } of l.sort((p, q) => p.len - q.len).slice(0, 40)) console.log(`M|  ${line}`);
}, 900_000);
