// @vitest-environment jsdom
import { appendFileSync } from 'node:fs';
import { useLiveSuspenseQuery } from '@tanstack/react-db';
import { act, render } from '@testing-library/react';
import type { Task, TaskScope } from '@tooday/shared';
import { Component, type PropsWithChildren, Suspense } from 'react';
import { it } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';
const out = (l: string) => appendFileSync(process.env.OUT ?? '/tmp/o', `## ${l}\n`);
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const;
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
class Bound extends Component<PropsWithChildren, { error?: Error }> {
  override state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) { return { error }; }
  override render() { return this.state.error ? <p>오류</p> : this.props.children; }
}
for (const detail of ['성공', '실패'] as const) it(`화면 ${detail}`, async () => {
  const { transport } = createOnlineOnlyTransport();
  const rows: Task[] = [task, { ...task, id: 't2', title: '둘' }, { ...task, id: 'far', title: '먼', date: '2026-01-01', projectId: null }];
  let signal = () => {}; let answer = () => {}; let seq = 1; let delta: Task[] = []; let asks = 0; let farGo = () => {}; let bad = detail === '실패';
  transport.snapshot = (s: TaskScope) => { const v = { tasks: rows.filter((t) => matchesScope(t, s)), projects: [project], cursor: seq }; if (s.kind !== 'task') return Promise.resolve(v); asks++; return new Promise((ok, no) => { const b = bad; farGo = () => (b ? no(new Error('503')) : ok(v)); if (!b && detail === '실패') ok(v); }); };
  transport.update = ({ id, patch }) => new Promise((ok) => { answer = () => ok({ task: { ...(rows.find((r) => r.id === id) as Task), ...patch, version: 9 } }); });
  transport.changes = async ({ cursor }) => ({ tasks: cursor < seq ? delta.map((t) => ({ ...t, syncSeq: seq, deleted: false })) : [], projects: [], cursor: seq, hasMore: false });
  transport.subscribe = (cb) => { signal = cb; return () => {}; };
  const data = createTaskServerCache('u1', transport);
  const log: string[] = [];
  function View({ scope, name }: { scope: typeof week | { kind: 'task'; id: string }; name: string }) {
    const { data: got } = useLiveSuspenseQuery(data.taskView(scope));
    const s = `${name}[${got.map((t) => `${t.title}:${t.status}`).join(' ')}]`; log.push(s); return <p>{s}</p>;
  }
  const Wait = ({ name }: { name: string }) => { log.push(`${name} 기다림`); return <p>wait</p>; };
  const pane = (scope: typeof week | { kind: 'task'; id: string }, name: string) => <Bound><Suspense fallback={<Wait name={name} />}><View scope={scope} name={name} /></Suspense></Bound>;
  await data.preload(week);
  const ui = render(<>{pane(week, '주')}</>); await wait();
  const cut = (what: string) => { out(`${detail} ${what}: ${log.splice(0).join(' → ')} || ${ui.container.textContent} | 상세 물음 ${asks}`); };
  cut('처음');
  let saving: Promise<unknown> = Promise.resolve();
  await act(async () => { saving = data.commands.setTaskStatus({ taskId: 't1', status: 'done' }).catch(() => {}); }); await wait(); cut('저장 멈춤');
  const remote = async (title: string) => { seq++; delta = [{ ...(rows[1] as Task), title, version: seq }]; await act(async () => signal()); await wait(); };
  await remote('둘2'); cut('다른 기기 1');
  ui.rerender(<>{pane(week, '주')}{pane({ kind: 'task', id: 'far' }, '상세')}</>); await wait(); cut('상세 여는 중');
  await remote('둘3'); cut('다른 기기 2'); await remote('둘4'); cut('다른 기기 3');
  await act(async () => farGo()); await wait(); cut('상세 답');
  bad = false; await remote('둘5'); cut('다른 기기 4'); await remote('둘6'); cut('다른 기기 5');
  await act(async () => { answer(); await saving; }); await wait(); cut('저장 답');
  await remote('둘7'); cut('다른 기기 6');
  ui.unmount(); await data.preload({ kind: 'task', id: 'far' }).then(() => out(`${detail} 다시 열기 됨 ${data.taskView({ kind: 'task', id: 'far' }).toArray.map((t) => t.title)}`), () => out(`${detail} 다시 열기 오류`));
  await data.dispose();
});
