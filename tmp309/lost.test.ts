// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { TRPC_ENDPOINT, type User } from '@tooday/shared';
import { afterEach, expect, it, vi } from 'vitest';
import { getRouter } from '@/router';
vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));
const A: User = { id: crypto.randomUUID(), email: 'one@example.com', name: '하나' };
const DENIED = { message: '로그인이 필요합니다.', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401 } };
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
function open(known: { user: User | null; status: number }) {
  const paths: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname.replace(`${TRPC_ENDPOINT}/`, '');
    paths.push(path);
    if (path === 'auth.getCurrentUser' && known.status === 200) return Response.json({ result: { data: { user: known.user } } });
    if (!known.user) return Response.json({ error: DENIED }, { status: 401 });
    return Response.json({ result: { data: path === 'task.snapshot' ? { tasks: [], projects: [], cursor: 1 } : { projects: [] } } });
  });
  vi.stubGlobal('EventSource', class extends EventTarget { close() {} });
  const router = getRouter();
  router.update({ ...router.options, history: createMemoryHistory({ initialEntries: ['/settings'] }) });
  return { router, paths };
}
const later = () => new Promise((r) => setTimeout(r, 400));
it.each([['쿠키 없음(200 없음)', 200], ['폐기된 쿠키(401)', 401]] as const)('15분 뒤 확인이 "없음"으로 바뀐 다음 비밀번호 바꾸기: %s', async (_n, status) => {
  const known = { user: A as User | null, status: 200 };
  const { router, paths } = open(known);
  await router.load();
  expect(router.state.location.pathname).toBe('/settings');
  known.user = null; known.status = status;
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.now() + 16 * 60_000);
  window.dispatchEvent(new Event('visibilitychange'));
  await later();
  const { auth, taskCacheSession } = router.options.context;
  console.log('다시 확인한 뒤', _n, router.state.location.pathname, '알던 사용자', taskCacheSession.userId, paths.join(','));
  const error = await auth.commands.changePassword({ currentPassword: 'x', newPassword: 'y' } as never).then(() => 'ok', (e: Error) => `${e.name}: ${e.message}`);
  await later();
  console.log('RESULT', _n, '→', router.state.location.pathname, '|', error, '|', paths.join(','));
});
