// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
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
const O = task.title;
type Trace = { sent: string[]; seen: string[]; end: string };
async function real(Screen: any, steps: string[]): Promise<Trace> {
  const rows = new Map<string, any>([[task.id, task], ['t2', { ...task, id: 't2', title: '둘째' }]]);
  let cursor = 1; const sent: string[] = [], seen: string[] = []; const answers: ((ok: boolean) => void)[] = [];
  const save = (id: string, p: any) => { cursor += 1; rows.set(id, { ...rows.get(id), ...p, version: cursor }); };
  const { transport } = createOnlineOnlyTransport();
  transport.snapshot = async () => ({ tasks: [...rows.values()], projects: [], cursor });
  transport.update = async ({ id, patch }: any) => { sent.push(patch.title); await new Promise<void>((ok, no) => answers.push((y) => (y ? ok() : no(new Error('x'))))); save(id, patch); return { task: rows.get(id) }; };
  transport.changes = async () => ({ tasks: [...rows.values()].map((r) => ({ ...r, syncSeq: r.version, deleted: false })), projects: [], cursor, hasMore: false });
  const cache = createTaskServerCache('u1', transport, { realtime: false });
  const view = (id: string) => <I18nProvider value={{ locale: 'ko', dictionary: t }}><TaskServerCacheProvider cache={cache}><TaskDetailSheetStoreProvider><Suspense fallback={null}><Screen taskId={id} /></Suspense></TaskDetailSheetStoreProvider></TaskServerCacheProvider></I18nProvider>;
  const { rerender } = render(view(task.id));
  const find = () => document.querySelector<HTMLInputElement>('input[aria-label]');
  while (!find()) await act(tick);
  const field = () => find()!;
  for (const s of steps) {
    const on = document.activeElement === field();
    if (s === '떠났다옴') {
      await act(async () => { rerender(view('t2')); await tick(); await tick(); });
      while (find()?.value !== '둘째') await act(tick);
      await act(async () => { rerender(view(task.id)); await tick(); await tick(); });
    } else await act(async () => {
      if (s === 'focus') field().focus();
      else if (s === 'blur') field().blur();
      else if (s === 'enter') { if (on) fireEvent.keyDown(field(), { key: 'Enter' }); }
      else if (s === 'esc') { if (on) fireEvent.keyDown(field(), { key: 'Escape' }); }
      else if (s === 'ok' || s === 'fail') answers.shift()?.(s === 'ok');
      else if (s.startsWith('남:')) { save(task.id, { title: s.slice(2) }); await cache.pull(); }
      else if (on) fireEvent.change(field(), { target: { value: s === '비움' ? '' : s } });
      await tick(); await tick();
    });
    seen.push(field().value);
  }
  for (let i = 0; i < 12; i += 1) await act(async () => { answers.shift()?.(true); await tick(); await tick(); });
  seen.push(field().value);
  const end = rows.get(task.id).title;
  cleanup(); await cache.dispose();
  return { sent, seen, end };
}
// 규칙만으로 따로 쓴 모형. start: 'shown' = 보이는 제목에서 시작, 'confirmed' = 확인된 제목에서 시작
function model(steps: string[], start: 'shown' | 'confirmed'): Trace {
  let server = O, base = O, on = false, own = 0, instance = 0;
  let queue: { title: string; n: number; at: number }[] = [];
  let draft: { text: string; start: string } | null = null;
  const sent: string[] = [], seen: string[] = []; let sentUpTo = 0; const all: { title: string }[] = [];
  const shown = () => queue.at(-1)?.title ?? base;
  const pending = () => queue.some((q) => q.at === instance && q.n === own);
  const flush = () => { const head = queue[0]; if (head && !(head as any).out) { (head as any).out = true; sent.push(head.title); } };
  const leave = () => {
    if (!on) return; on = false;
    if (!draft) return;
    const text = draft.text.trim();
    if (text !== '' && text !== shown() && (pending() || text !== draft.start)) { draft = { text, start: draft.start }; own += 1; queue.push({ title: text, n: own, at: instance }); flush(); }
    else if (text !== '' && pending() && text === shown()) draft = { text, start: draft.start };
    else draft = null;
  };
  const settle = (ok: boolean) => {
    const head = queue.shift(); if (!head) return;
    if (ok) { server = head.title; base = head.title; if (head.at === instance) { if (head.n === own && draft?.text === head.title) draft = null; if (draft) draft = { ...draft, start: head.title }; } }
    flush();
  };
  for (const s of steps) {
    if (s === '떠났다옴') { draft = null; on = false; instance += 1; own = 0; }
    else if (s === 'focus') on = true;
    else if (s === 'blur' || s === 'enter') leave();
    else if (s === 'esc') { if (on) draft = null; }
    else if (s === 'ok' || s === 'fail') settle(s === 'ok');
    else if (s.startsWith('남:')) { server = s.slice(2); base = server; }
    else if (on) { const text = s === '비움' ? '' : s; if (text !== (draft?.text ?? shown())) draft = { text, start: draft?.start ?? (start === 'shown' ? shown() : base) }; }
    seen.push(draft?.text ?? shown());
  }
  while (queue.length) settle(true);
  seen.push(draft?.text ?? shown());
  void all; void sentUpTo;
  return { sent, seen, end: server };
}
const CASES: [string, string][] = [
  ['고쳤다 되돌림, 남이 T', 'focus A 회의 남:T blur'],
  ['겹친 저장 둘 다 실패, A로 고침', 'focus A blur focus B blur fail fail focus A blur'],
  ['겹친 저장 둘 다 실패, 남 T, 처음 제목으로 되돌림', 'focus A blur focus B blur fail fail 남:T focus 회의 blur'],
  ['앞만 실패, 뒤는 됨, A로 고침', 'focus A blur focus B blur fail ok focus A blur'],
  ['앞만 됨, 뒤는 실패, 처음 제목으로 고침', 'focus A blur focus B blur ok fail focus 회의 blur'],
  ['앞만 됨, 뒤는 실패, 남 T, A로 되돌림', 'focus A blur focus B blur ok fail 남:T focus A blur'],
  ['저장 중 남 T, 됨', 'focus A blur 남:T ok'],
  ['저장 중 남 T, 실패, 그대로 다시 나감', 'focus A blur 남:T fail focus blur'],
  ['저장 중 남 T, 실패, 되돌림', 'focus A blur 남:T fail focus 회의 blur'],
  ['저장 중 들어옴, 그대로 나감, 실패, 다시', 'focus A blur focus blur fail focus blur'],
  ['저장 중 들어옴, 처음 제목, 실패, 남 T, 나감', 'focus A blur focus 회의 fail 남:T blur'],
  ['저장 중 화면을 떠났다 옴, 실패, A로 고침', 'focus A blur 떠났다옴 fail focus A blur'],
  ['저장 중 떠났다 옴, B를 쓰고, 실패, A로 고침', 'focus A blur 떠났다옴 focus B fail A blur'],
  ['저장 중 떠났다 옴, B를 쓰고, 됨, 남 T, A로 되돌림', 'focus A blur 떠났다옴 focus B ok 남:T A blur'],
  ['고친 채 떠남', 'focus A 떠났다옴 ok'],
  ['Escape 뒤 남 T', 'focus A esc 남:T blur'],
  ['저장 중 Escape, 실패, A로 고침', 'focus A blur focus esc fail A blur'],
  ['저장 중 Escape, 처음 제목, 실패, A로 고침', 'focus A blur focus esc 회의 fail A blur'],
  ['저장 중 Escape, B, 실패, A로 고침', 'focus A blur focus esc B fail A blur'],
  ['저장 중 Escape, B, 실패, A로 고침, 한 번 더 A', 'focus A blur focus esc B fail A blur focus A blur'],
  ['저장 중 Escape, 처음 제목으로 고치고 나감', 'focus A blur focus esc 회의 blur ok ok'],
  ['저장 중 비우고 나감, 실패', 'focus A blur focus 비움 blur fail'],
  ['저장 중 비우고 나감, B, 실패, A로 고침', 'focus A blur focus 비움 blur focus B fail A blur'],
  ['비움, 남 T, 나감', 'focus 비움 남:T blur'],
  ['Enter 뒤 다시 그대로 나감', 'focus A enter focus blur ok 남:T'],
  ['빈칸만 다름, 저장 중 아님, 남 T', 'focus 회의_ 남:T blur'],
  ['저장 중 빈칸을 쓰는 사이 됨, 이어 씀', 'focus A blur focus A_ ok A_B blur'],
];
const read = (s: string) => s.split(' ').map((x) => x.replace('_', ' '));
const load = async (v: string) => (await import(`./${v}.tsx`)).TaskDetailScreen;
const line = (x: Trace) => `보냄 ${x.sent.join('→') || '없음'}, DB ${x.end}, 칸 "${x.seen.at(-1)}"`;
it('cases', async () => {
  for (const [name, steps] of CASES) {
    console.log(`M|## ${name} [${steps}]`);
    for (const v of ['main', 'mine', 'nul']) { const x = await real(await load(v), read(steps)); console.log(`M|  ${v}: ${line(x)}`); if (v === 'mine') { const m = model(read(steps), 'shown'); console.log(`M|  모형${m.sent.join() === x.sent.join() && m.seen.join('|') === x.seen.join('|') && m.end === x.end ? ' 같음' : ` 다름: ${line(m)} / ${m.seen.join('|')} vs ${x.seen.join('|')}`}`); } }
  }
}, 200_000);
it('fuzz', async () => {
  let seed = (Number(process.env.SEED ?? 1) * 2654435761) >>> 0;
  const rnd = (n: number) => { seed = (seed + 0x6d2b79f5) >>> 0; let x = seed; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) % n; };
  const texts = ['A', 'A', 'B', '회의', '회의', 'A ', '비움'];
  const text = () => texts[rnd(texts.length)]!;
  const edit = () => ['focus', text(), rnd(4) ? 'blur' : 'enter'];
  const more = [edit, edit, edit, () => ['focus'], () => ['focus', text()], () => [text()], () => ['blur'], () => ['esc'], () => ['ok'], () => ['ok'], () => ['fail'], () => ['fail'], () => ['남:T'], () => ['남:회의'], () => ['떠났다옴']];
  const v = process.env.VARIANT ?? 'mine', Screen = await load(v), Main = await load('main');
  const N = Number(process.env.N ?? 500); let same = 0; const diffs: string[] = []; let ideal = 0, limit = 0, mainDiff = 0; const limits: string[] = [], onlyMain: string[] = [];
  const kind = { overlap: 0, fail: 0, left: 0 };
  for (let i = 0; i < N; i += 1) {
    const steps = [...edit(), ...Array.from({ length: 2 + rnd(8) }, () => more[rnd(more.length)]!()).flat(), 'blur'];
    const x = await real(Screen, steps), m = model(steps, 'shown'), c = model(steps, 'confirmed');
    if (steps.includes('fail')) kind.fail += 1; if (steps.includes('떠났다옴')) kind.left += 1; if (x.sent.length > 1) kind.overlap += 1;
    if (m.sent.join() === x.sent.join() && m.seen.join('|') === x.seen.join('|') && m.end === x.end) same += 1; else diffs.push(`${steps.join(' ')} | 화면 ${x.sent.join('→')} [${x.seen.join('|')}] ${x.end} | 모형 ${m.sent.join('→')} [${m.seen.join('|')}] ${m.end}`);
    if (!steps.includes('떠났다옴') && (c.sent.join() !== x.sent.join() || c.end !== x.end)) { limit += 1; limits.push(`${steps.join(' ')} | 화면 ${x.sent.join('→')} 끝 ${x.end} | 확인된 제목 모형 ${c.sent.join('→')} 끝 ${c.end}`); }
    const o = await real(Main, steps); if (o.sent.join() !== x.sent.join()) mainDiff += 1;
  }
  console.log(`M|${v} 씨앗 ${process.env.SEED}: ${N}개, 모형과 같음 ${same}, 확인된 제목 모형과 보낸 것이 다름 ${limit}, main과 보낸 것이 다름 ${mainDiff} (실패 있음 ${kind.fail}, 떠났다 옴 ${kind.left}, 둘 이상 보냄 ${kind.overlap})`);
  for (const l of [diffs, limits]) { console.log('M|  --'); for (const d of l.sort((a, b) => a.length - b.length).slice(0, 14)) console.log(`M|  ${d}`); }
}, 1_000_000);
