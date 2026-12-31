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
const CASES: [string, string, string][] = [
  ['A 저장이 도는 동안 B도 보냄, 둘 다 실패, A로 고침', 'focus A blur focus B blur fail fail focus A blur', 'A'],
  ['둘 다 실패, 남이 T로 바꿈, 처음 제목으로 되돌림', 'focus A blur focus B blur fail fail focus 남:T 회의 blur', 'T'],
  ['A는 되고 B는 실패, 처음 제목으로 고침', 'focus A blur focus B blur ok fail focus 회의 blur', '회의'],
  ['A는 실패, B가 도는 동안 처음 제목으로 고침, B는 됨', 'focus A blur focus B blur fail focus 회의 ok blur', '회의'],
  ['저장 중 다시 들어와 있다가 실패, 그대로 나감', 'focus A blur focus fail blur', 'A'],
  ['저장 중 다시 들어옴, 실패, 남이 T로, 처음 제목으로 되돌림', 'focus A blur focus fail 남:T 회의 blur', 'T'],
  ['저장 중 남이 T로, 실패, 다시 들어갔다 나감', 'focus A blur 남:T fail focus blur', 'A'],
  ['저장 중 남이 T로, 실패, 처음 제목으로 되돌림', 'focus A blur 남:T fail focus 회의 blur', 'T'],
  ['저장 중 처음 제목으로 고치고, 된 뒤 나감', 'focus A blur focus 회의 ok blur', '회의'],
  ['저장 중 처음 제목으로 고치고 나감', 'focus A blur focus 회의 blur ok', '회의'],
  ['고쳤다 되돌리고 남이 T로', 'focus A 회의 남:T blur', 'T'],
  ['고친 채 남이 T로', 'focus A 남:T blur', 'A'],
  ['A는 되고 B는 실패, B 그대로 다시 나감', 'focus A blur focus B blur ok fail focus blur', 'B'],
  ['A와 B가 도는 동안 A로 다시 고침, 둘 다 됨', 'focus A blur focus B blur focus A ok ok blur', 'A'],
  ['A와 B가 도는 동안 A로 다시 고치고 나감', 'focus A blur focus B blur focus A blur ok ok ok', 'A'],
  ['둘 다 된 뒤 남이 T로', 'focus A blur focus B blur ok ok 남:T', 'T'],
  ['둘 다 실패, 처음 제목을 두고 남이 T로', 'focus A blur focus B blur fail fail focus 회의 남:T blur', 'T'],
  ['A는 됨, 남이 T로, B는 실패, A로 고침', 'focus A blur focus B blur ok 남:T fail focus A blur', 'T'],
  ['저장 중 들어갔다 그대로 나감, 실패, 다시 들어갔다 나감', 'focus A blur focus blur fail focus blur', 'A'],
  ['저장 중 들어갔다 그대로 나감, 다시 들어와 처음 제목, 실패, A로 고침', 'focus A blur focus blur focus 회의 fail A blur', 'A'],
  ['저장 중 들어갔다 그대로 나감, 다시 들어와 처음 제목, 실패, 남이 T로', 'focus A blur focus blur focus 회의 fail 남:T blur', 'T'],
  ['저장 중 들어갔다 그대로 나감, 됨, 남이 T로', 'focus A blur focus blur ok 남:T', 'T'],
  ['저장 중 Escape, 처음 제목, 실패, A로 고침', 'focus A blur focus esc 회의 fail A blur', 'A'],
  ['A는 실패, B는 됨', 'focus A blur focus B blur fail ok', 'B'],
];
it('cases', async () => {
  for (const [name, steps, want] of CASES) {
    const out: string[] = [];
    for (const v of ['main', 'design', 'mine', 'both', 'keep']) {
      const { log } = await run((await import(`./${v}.tsx`)).TaskDetailScreen, steps.split(' '));
      const end = log.at(-1)!.slice(2), seen = log.filter((l) => !l.startsWith('보냄')).at(-2)!.split(' ')[0];
      out.push(`${v} ${end}${end === want ? '' : ' ✗'}${seen === want ? '' : `(보임 ${seen})`}`);
    }
    console.log(`M|${name}: 맞는 답 ${want} | ${out.join(' | ')}`);
  }
}, 100_000);
const [A, B] = (process.env.PAIR ?? 'main,mine').split(',');
it('fuzz', async () => {
  const a = (await import(`./${A}.tsx`)).TaskDetailScreen, b = (await import(`./${B}.tsx`)).TaskDetailScreen;
  let seed = Number(process.env.SEED ?? 7) * 7919; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const all = ['focus', 'blur', 'focus', 'blur', 'esc', 'ok', 'fail', 'A', 'B', '회의', 'A', '회의', '남:T', '남:A', '남:회의'];
  let n = 0, sentDiff = 0, seenDiff = 0, pullDiff = 0; const shown: { len: number; line: string }[] = [], shownSeen: { len: number; line: string }[] = [];
  const N = Number(process.env.N ?? 600);
  for (let i = 0; i < N; i += 1) {
    const texts = ['A', 'B', '회의'], text = () => texts[rnd(3)]!; const more = [() => ['focus', text(), 'blur'], () => ['focus', text(), 'blur'], () => ['ok'], () => ['fail'], () => ['fail'], () => ['남:T'], () => ['focus', text()], () => ['blur']]; const steps = process.env.DENSE ? [...['focus', text(), 'blur', 'focus', text(), 'blur'], ...Array.from({ length: 2 + rnd(5) }, () => more[rnd(more.length)]!()).flat(), 'blur'] : ['focus', ...Array.from({ length: 3 + rnd(9) }, () => all[rnd(all.length)]!), 'blur'];
    const x = await run(a, steps), y = await run(b, steps); n += 1;
    if (x.sent.join() !== y.sent.join()) { sentDiff += 1; { const left = [...x.sent.slice(0, -1)]; for (const e of y.sent.slice(0, -1)) { const i = left.indexOf(e); if (i < 0) console.log('M|!! 새로 보냄', steps.join(' ')); else left.splice(i, 1); } } shown.push({ len: steps.length, line: `${steps.join(' ')} | ${A} ${x.sent.join(' ')} | ${B} ${y.sent.join(' ')}` }); }
    else if (x.log.join() !== y.log.join()) { seenDiff += 1; shownSeen.push({ len: steps.length, line: `${steps.join(' ')} | ${A} ${x.log.join(',')} | ${B} ${y.log.join(',')}` }); }
    if (x.pulls !== y.pulls) pullDiff += 1;
  }
  console.log(`M|씨앗 ${process.env.SEED} ${A} 대 ${B}: ${n}개 중 보낸 것이 다름 ${sentDiff}, 보이는 것만 다름 ${seenDiff}, 당긴 횟수 다름 ${pullDiff}`);
  for (const l of [shown, shownSeen]) for (const { line } of l.sort((p, q) => p.len - q.len).slice(0, 40)) console.log(`M|  ${line}`);
}, 900_000);
