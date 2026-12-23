// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { TRPC_ENDPOINT } from '@tooday/shared';
import { expect, it, vi } from 'vitest';
import { getRouter } from '@/router';
vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));
const USER = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', email: 'one@example.com', name: '하나' };
const NEW_TASK = { id: '9b2f7c1e-0d6a-4c55-8f0e-2a4f5b6c7d8e', title: '회의', projectId: null, date: '2026-12-23', startAt: '09:00', durationMin: 30 };
it('옛 웹이 409 ACCOUNT_CHANGED와 account-changed를 받으면', async () => {
  let changed = false; const names: string[] = []; const sources: EventTarget[] = [];
  const ok: Record<string, object> = { 'task.snapshot': { tasks: [], projects: [], cursor: 1 }, 'task.changes': { tasks: [], projects: [], cursor: 1, hasMore: false }, 'task.projects': { projects: [] } };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const name = new URL(String(input)).pathname.replace(`${TRPC_ENDPOINT}/`, ''); names.push(name);
    if (name === 'auth.getCurrentUser') return Response.json({ result: { data: { user: USER } } });
    if (changed) return Response.json({ error: { message: '다른 계정으로 로그인되어 있습니다.', code: -32009, data: { code: 'CONFLICT', httpStatus: 409, path: name, appCode: 'ACCOUNT_CHANGED' } } }, { status: 409 });
    return Response.json({ result: { data: ok[name] } });
  }));
  vi.stubGlobal('EventSource', class extends EventTarget { constructor() { super(); sources.push(this); } close() {} });
  const router = getRouter(); const { auth, taskCacheSession } = router.options.context;
  router.update({ ...router.options, history: createMemoryHistory({ initialEntries: ['/projects'] }) });
  await router.load(); const cache = taskCacheSession.get(USER.id);
  await vi.waitFor(() => expect(names).toContain('task.changes'));
  changed = true; names.length = 0;
  sources.at(-1)?.dispatchEvent(new Event('account-changed'));
  await new Promise((r) => setTimeout(r, 300)); console.log('account-changed 뒤 요청', names);
  const error = await cache.commands.createTask(NEW_TASK).catch((e: unknown) => e);
  console.log('저장 뒤 요청', names, String(error), JSON.stringify((error as { data?: object }).data));
  const all = await auth.commands.logoutAll().catch((e: unknown) => e);
  console.log('모든 기기 로그아웃', names, String(all), '화면', router.state.location.pathname);
  names.length = 0; sources.at(-1)?.dispatchEvent(new Event('change')); await new Promise((r) => setTimeout(r, 6000)); console.log('변경 신호 뒤 6초 동안 요청', names, router.state.location.pathname);
}, 20000);
