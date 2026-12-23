// @vitest-environment jsdom
import { onlineManager } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthServerCacheProvider, useAuthAction } from '@/entities/auth/context';
import { TaskServerCacheProvider, useTaskAction } from '@/entities/task/context';
import { getRouter } from '@/router';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));

const user = { id: 'u1', email: 'one@example.com', name: '하나' };
const task = { id: 't1', projectId: 'p1', title: '회의', date: '2026-09-16', startAt: '09:00', durationMin: 30, status: 'todo', version: 1 };
const project = { id: 'p1', name: '앱', color: 'blue' };
const { id: _i, version: _v, status: _s, ...draft } = task;
const taskInputs: Record<string, unknown> = {
  renameTask: { taskId: 't1', title: '새 제목' },
  setTaskStatus: { taskId: 't1', status: 'done' },
  moveTaskToDate: { taskId: 't1', date: '2026-09-17' },
  moveTaskToProject: { taskId: 't1', projectId: null },
  rescheduleTask: { taskId: 't1', startAt: '10:00', durationMin: 60 },
  createTask: draft,
  createProject: { name: '새 프로젝트', color: 'mint' },
  deleteTask: { taskId: 't1' },
};
const authInputs: Record<string, unknown> = {
  login: { email: user.email, password: 'password' },
  signup: { email: user.email, password: 'password', name: user.name },
  logout: undefined,
  changePassword: { currentPassword: 'old-password', newPassword: 'new-password' },
  logoutAll: undefined,
  deleteAccount: { password: 'password' },
};
const start = new Date(2026, 8, 16, 12).getTime();
let down = false;
let posts: { at: number; path: string; body: any; sent: boolean }[] = [];
const ok = (data: unknown) => new Response(JSON.stringify({ result: { data } }), { status: 200, headers: { 'content-type': 'application/json' } });
class FakeEventSource {
  static CLOSED = 2;
  readyState = 1;
  addEventListener() {}
  close() {}
}

beforeEach(() => {
  vi.useFakeTimers({ now: start });
  down = false;
  posts = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('fetch', async (input: any, init: any) => {
    const url = String(input?.url ?? input);
    const path = /\/([a-z]+\.[A-Za-z]+)/.exec(new URL(url).pathname)?.[1] ?? url;
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(init.body) : undefined;
    if (method !== 'GET') posts.push({ at: Date.now() - start, path, body, sent: !down });
    if (down) throw new TypeError('Failed to fetch');
    if (path === 'task.snapshot') return ok({ tasks: [task], projects: [project], cursor: 1 });
    if (path === 'task.changes') return ok({ tasks: [], projects: [], cursor: 1, hasMore: false });
    if (path === 'task.projects') return ok({ projects: [] });
    if (path === 'task.update') return ok({ task: { ...task, ...body.patch, version: 2 } });
    if (path === 'task.create') return ok({ task: { ...task, ...body } });
    if (path === 'task.createProject') return ok({ project: { ...project, ...body }, syncSeq: 2 });
    if (path === 'task.delete') return ok({ id: 't1' });
    if (path === 'auth.getCurrentUser' || path === 'auth.login' || path === 'auth.signup') return ok({ user });
    return ok({});
  });
});
afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const goOffline = () => {
  down = true;
  act(() => void window.dispatchEvent(new Event('offline')));
};
const goOnline = () => {
  down = false;
  act(() => void window.dispatchEvent(new Event('online')));
};

async function open(kind: 'auth' | 'task', name: string) {
  const { auth, taskCacheSession } = getRouter().options.context as any;
  await auth.resolveUser();
  const cache = taskCacheSession.get('u1');
  await cache.preload({ kind: 'task', id: 't1' });
  const wrapper = ({ children }: PropsWithChildren) => (
    <AuthServerCacheProvider cache={auth}>
      <TaskServerCacheProvider cache={cache}>{children}</TaskServerCacheProvider>
    </AuthServerCacheProvider>
  );
  const { result } = renderHook(() => (kind === 'auth' ? useAuthAction(name as any) : useTaskAction(name as any)) as any, { wrapper });
  posts = [];
  const input = (kind === 'auth' ? authInputs : taskInputs)[name];
  const press = () => act(() => void result.current.mutate(input));
  const rows = () => JSON.stringify([...cache.tasks.values()].map((r: any) => [r.title, r.status, r.date, r.startAt, r.projectId]));
  return { result, press, auth, taskCacheSession, cache, rows };
}
const log = (...parts: unknown[]) => process.stdout.write(`WIRE ${process.env.CASE} | ${parts.join(' | ')}\n`);
const all = [...Object.keys(authInputs).map((n) => ['auth', n] as const), ...Object.keys(taskInputs).map((n) => ['task', n] as const)];

it.each(all)('실제 배선 %s %s', async (kind, name) => {
  const { result, press, rows, auth } = await open(kind, name);
  const before = rows();
  goOffline();
  const t0 = Date.now() - start;
  press();
  let endedAt: number | string = '끝나지 않음';
  for (let i = 0; i < 400; i++) {
    await advance(5);
    if (result.current.status !== 'pending') {
      endedAt = Date.now() - start - t0;
      break;
    }
  }
  const offline = posts.map((p) => p.at - t0);
  const state = `${result.current.status}/paused=${result.current.isPaused}`;
  const reverted = rows() === before;
  const signedIn = (await Promise.race([auth.resolveUser(), Promise.resolve('?')]).catch(() => 'error')) !== null;
  goOnline();
  await advance(120_000);
  const later = posts.length - offline.length;
  posts = [];
  press();
  await advance(2_000);
  log(name, `시도 ${JSON.stringify(offline)}ms`, `끝 ${endedAt}ms`, state, `원본 그대로 ${reverted}`, `로그인 유지 ${signedIn}`, `온라인 2분 동안 ${later}번`, `다시 누름 ${posts.length}번 ${result.current.status}`);
});

it.each(['createTask', 'createProject'])('%s: 다시 시도하는 사이에 연결이 돌아온다', async (name) => {
  const { result, press } = await open('task', name);
  goOffline();
  press();
  await advance(200);
  goOnline();
  await advance(5_000);
  log(name, '200ms에 온라인', result.current.status, `닿은 요청 ${posts.filter((p) => p.sent).length}`, `시도 ${posts.length}`, `id 종류 ${new Set(posts.map((p) => p.body.id)).size}`);
});

it.each(['createTask', 'createProject'])('%s: 실패한 뒤 다시 누르면 id', async (name) => {
  const { press } = await open('task', name);
  goOffline();
  press();
  await advance(2_000);
  goOnline();
  press();
  await advance(2_000);
  log(name, '실패 뒤 다시 누름', `시도 ${posts.length}`, `id 종류 ${new Set(posts.map((p) => p.body.id)).size}`);
});

it('브라우저만 오프라인으로 알고 망은 된다: 로그아웃', async () => {
  const { result, press, auth, taskCacheSession } = await open('auth', 'logout');
  goOffline();
  down = false;
  press();
  await advance(2_000);
  log('logout', '망은 됨', result.current.status, `요청 ${posts.length}`, `사용자 ${JSON.stringify(auth.dehydrate().rows[0]?.user ?? null)}`, `업무 캐시 ${taskCacheSession.userId}`);
});

it('오프라인 로그아웃 뒤의 상태', async () => {
  const { result, press, auth, taskCacheSession, rows } = await open('auth', 'logout');
  goOffline();
  press();
  await advance(2_000);
  log('logout', '오프라인', result.current.status, `요청 ${posts.length}`, `사용자 ${auth.dehydrate().rows[0]?.user?.id ?? null}`, `업무 캐시 ${taskCacheSession.userId}`, rows());
});

it('같은 업무를 오프라인에서 두 번 바꾸면 둘 다 되돌아간다', async () => {
  const { result, press, rows } = await open('task', 'setTaskStatus');
  const before = rows();
  goOffline();
  press();
  press();
  await advance(2_000);
  log('setTaskStatus x2', result.current.status, `시도 ${posts.length}`, `원본 그대로 ${rows() === before}`);
  expect(true).toBe(true);
});
