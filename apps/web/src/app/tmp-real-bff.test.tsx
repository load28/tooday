// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AppRouter } from '@tooday/bff';
import { createTRPCClient, httpLink } from '@trpc/client';
import { Suspense } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { retryIdempotent } from '@/app/idempotent-retry';
import { responseFreeErrors } from '@/app/response-free-errors';
import { TaskServerCacheProvider } from '@/entities/task/context';
import type { TaskTransport } from '@/entities/task/ports';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';
import { NewProjectSheet } from '@/features/projects/new-project-sheet';
import { NewTaskScreen } from '@/features/tasks/new-task-screen';
import { NewTaskSheetStoreProvider } from '@/features/tasks/new-task-sheet-store';
import { getDictionary, I18nProvider } from '@/shared/i18n';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ history: { back: vi.fn() } }),
}));

const t = getDictionary('ko');
const url = 'http://127.0.0.1:3902/trpc';
const now = new Date(2026, 8, 16, 12).getTime();
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const;
type Mode = 'lost' | 'overlap' | 'refused' | 'anonymous' | 'gateway';
const plan: Mode[] = [];
const sent: { id: string; mode: string; status?: number }[] = [];
const background: Promise<unknown>[] = [];
let cookie = '';
let n = 0;

const raw = async (input: RequestInfo | URL, init: RequestInit | undefined, withCookie = true) => {
  const headers = new Headers(init?.headers);
  headers.set('origin', 'http://localhost:3000');
  if (withCookie && cookie) headers.set('cookie', cookie);
  return fetch(input, { method: init?.method, body: init?.body, headers });
};
const link = (faulty: boolean) =>
  createTRPCClient<AppRouter>({
    links: [
      responseFreeErrors,
      httpLink({
        url,
        fetch: async (input, init) => {
          const target = String(input);
          if (!faulty || !/task\.create/.test(target)) return raw(input, init as RequestInit);
          const mode = plan.shift();
          const entry: (typeof sent)[number] = { id: JSON.parse(String(init?.body)).id, mode: mode ?? 'ok' };
          sent.push(entry);
          if (mode === 'refused') throw new TypeError('Failed to fetch');
          if (mode === 'overlap') {
            background.push(raw(input, init as RequestInit).then((r) => r.text()));
            throw new TypeError('Failed to fetch');
          }
          const response = await raw(input, init as RequestInit, mode !== 'anonymous');
          entry.status = response.status;
          if (mode === 'lost') throw new TypeError('Failed to fetch');
          if (mode === 'gateway') return new Response('bad gateway', { status: 502 });
          return response;
        },
      }),
    ],
  });
const rpc = link(true);
const other = link(false);

beforeAll(async () => {
  const response = await fetch(`${url}/auth.signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
    body: JSON.stringify({ email: `r${Date.now()}@tooday.app`, name: 'r', password: `Aa1!${crypto.randomUUID()}` }),
  });
  expect(response.status).toBe(200);
  cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
});

const transport: TaskTransport = {
  snapshot: (scope) => rpc.task.snapshot.query(scope),
  changes: (request) => rpc.task.changes.query(request),
  update: (input) => rpc.task.update.mutate(input),
  create: (input, signal) => retryIdempotent(() => rpc.task.create.mutate(input), { signal, baseDelayMs: 1 }),
  remove: (id) => rpc.task.delete.mutate({ id }),
  createProject: (input, signal) => retryIdempotent(() => rpc.task.createProject.mutate(input), { signal, baseDelayMs: 1 }),
  subscribe: () => () => {},
  summaries: () => rpc.task.projects.query(),
  insights: (input) => rpc.task.insights.query(input),
};

const caches: TaskServerCache[] = [];
afterEach(async () => {
  cleanup();
  plan.length = 0;
  sent.length = 0;
  await Promise.all(caches.splice(0).map((cache) => cache.dispose()));
});

const forms = [
  {
    name: '업무',
    ui: (
      <NewTaskSheetStoreProvider>
        <NewTaskScreen now={now} renderNewProjectSheet={() => null} />
      </NewTaskSheetStoreProvider>
    ),
    label: t.taskNew.titlePlaceholder,
    submit: t.taskNew.create,
    rows: async (text: string) =>
      (await other.task.snapshot.query(week)).tasks.filter(({ title }) => title.startsWith(text)).map(({ id, title }) => ({ id, text: title })),
    shown: (cache: TaskServerCache, text: string) => cache.tasks.toArray.filter(({ title }) => title.startsWith(text)).length,
  },
  {
    name: '프로젝트',
    ui: <NewProjectSheet open onClose={() => {}} onCreated={() => {}} />,
    label: t.projectNew.nameLabel,
    submit: t.projectNew.create,
    rows: async (text: string) =>
      (await other.task.snapshot.query({ kind: 'projects' })).projects
        .filter(({ name }) => name.startsWith(text))
        .map(({ id, name }) => ({ id, text: name })),
    shown: (cache: TaskServerCache, text: string) => cache.projects.toArray.filter(({ name }) => name.startsWith(text)).length,
  },
];

async function open(form: (typeof forms)[number]) {
  n += 1;
  const text = `시험${n}-`;
  const cache = createTaskServerCache('u1', transport, { realtime: false });
  caches.push(cache);
  await cache.preload(week);
  render(
    <I18nProvider value={{ locale: 'ko', dictionary: t }}>
      <TaskServerCacheProvider cache={cache}>
        <Suspense fallback={null}>{form.ui}</Suspense>
      </TaskServerCacheProvider>
    </I18nProvider>,
  );
  fireEvent.change(await screen.findByLabelText(form.label), { target: { value: text } });
  const button = () => screen.findByRole('button', { name: form.submit });
  const press = async (...modes: Mode[]) => {
    plan.push(...modes);
    const before = sent.length;
    fireEvent.click(await button());
    await waitFor(() => expect(sent.length).toBeGreaterThan(before));
    await waitFor(async () => expect((await button()).getAttribute('data-loading')).toBeNull(), { timeout: 5000 });
    return screen.queryByText(t.common.error.unexpected) === null ? '성공' : '오류';
  };
  return { text, cache, press };
}
const ids = () => new Set(sent.map(({ id }) => id)).size;

describe.each(forms)('실제 BFF: $name', (form) => {
  it('답을 세 번 모두 잃고 다시 누르면 하나다', async () => {
    const { text, press, cache } = await open(form);
    expect(await press('lost', 'lost', 'lost')).toBe('오류');
    expect(await press()).toBe('성공');
    expect(await form.rows(text)).toHaveLength(1);
    expect(form.shown(cache, text)).toBe(1);
    expect(ids()).toBe(1);
  });
  it('서버가 처리하는 중에 겹쳐 다시 보내도 하나다', async () => {
    const { text, press } = await open(form);
    expect(await press('overlap', 'overlap', 'overlap')).toBe('오류');
    expect(await press('overlap', 'overlap')).toBe('성공');
    await Promise.all(background.splice(0));
    expect(await form.rows(text)).toHaveLength(1);
  });
  it('502로 끝난 뒤, 401로 거절된 뒤 다시 눌러도 하나다', async () => {
    const { text, press } = await open(form);
    expect(await press('gateway', 'gateway', 'gateway')).toBe('오류');
    expect(await press('anonymous')).toBe('오류');
    expect(sent.at(-1)?.status).toBe(401);
    expect(await press()).toBe('성공');
    expect(await form.rows(text)).toHaveLength(1);
  });
  it('서버에 닿지 못했으면 다시 눌러 하나 생기고, 성공한 뒤 또 누르면 둘이다', async () => {
    const { text, press } = await open(form);
    expect(await press('refused', 'refused', 'refused')).toBe('오류');
    expect(await form.rows(text)).toHaveLength(0);
    expect(await press()).toBe('성공');
    expect(await press('lost')).toBe('성공');
    expect(await form.rows(text)).toHaveLength(2);
    expect(ids()).toBe(2);
  });
});

describe('실제 BFF: 업무만', () => {
  const form = forms[0] as (typeof forms)[number];
  it('그 사이 지워졌으면 404이고 화면에 남지 않으며, 또 눌러야 하나 생긴다', async () => {
    const { text, press, cache } = await open(form);
    expect(await press('lost', 'lost', 'lost')).toBe('오류');
    const [row] = await form.rows(text);
    await other.task.delete.mutate({ id: row?.id ?? '' });
    expect(await press()).toBe('오류');
    expect(sent.at(-1)?.status).toBe(404);
    expect(form.shown(cache, text)).toBe(0);
    await cache.pull();
    expect(form.shown(cache, text)).toBe(0);
    expect(await form.rows(text)).toHaveLength(0);
    expect(await press()).toBe('성공');
    expect(await form.rows(text)).toHaveLength(1);
    expect(form.shown(cache, text)).toBe(1);
  });
  it('델타로 먼저 보인 뒤 다시 눌러도, 그 사이 고쳐졌어도 하나다', async () => {
    const { text, press, cache } = await open(form);
    expect(await press('lost', 'lost', 'lost')).toBe('오류');
    const [row] = await form.rows(text);
    await other.task.update.mutate({ id: row?.id ?? '', patch: { title: `${text}고침` } });
    await cache.pull();
    expect(form.shown(cache, text)).toBe(1);
    expect(await press()).toBe('성공');
    expect(await form.rows(text)).toEqual([{ id: row?.id, text: `${text}고침` }]);
    expect(cache.tasks.toArray.filter(({ title }) => title.startsWith(text)).map(({ title }) => title)).toEqual([`${text}고침`]);
  });
});
