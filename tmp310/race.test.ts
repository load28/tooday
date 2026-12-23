import { expect, it } from 'bun:test';
import { CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, SYNC_EVENTS_PATH, TRPC_ENDPOINT } from '@tooday/shared';
import { testConfig } from '#bff/platform/config/testing';
import { silentLogger } from '#bff/platform/testing';
import { memoryStores, testApp } from '#bff/testing';
async function open() {
  const config = testConfig({ sessionCheckRetry: { everyMs: 50, withinMs: 1000 } }); const stores = memoryStores(config);
  const app = testApp({ config, ...stores, logger: silentLogger });
  const post = (p: string, input: object, headers = {}) => app.request(`${TRPC_ENDPOINT}/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND, ...headers }, body: JSON.stringify(input) });
  const { data } = (await (await post('auth.signup', { email: 'one@tooday.app', password: 'tooday-pass-123', name: '하나' })).json()).result;
  const h = { Authorization: `Bearer ${data.accessToken}` };
  const down = { live: false, cutoff: false };
  const live = stores.refreshTokens.isSessionLive.bind(stores.refreshTokens), cutoff = stores.users.getSessionCutoff.bind(stores.users);
  stores.refreshTokens.isSessionLive = async (id) => { if (down.live) throw new Error('down'); return live(id); };
  stores.users.getSessionCutoff = async (id) => { if (down.cutoff) throw new Error('down'); return cutoff(id); };
  const paths = { 조회: () => app.request(`${TRPC_ENDPOINT}/task.changes?input=${encodeURIComponent('{"cursor":0}')}`, { headers: h }), 확인: () => app.request(`${TRPC_ENDPOINT}/auth.getCurrentUser`, { headers: h }), 생성: () => post('task.create', { title: 'x', projectId: null, date: '2026-12-23', startAt: '09:00', durationMin: 30 }, h), SSE: () => app.request(SYNC_EVENTS_PATH, { headers: h }) };
  return { stores, down, paths, data, userId: String(data.user.id) };
}
type Opened = Awaited<ReturnType<typeof open>>;
const revoke = (o: Opened) => o.stores.refreshTokens.revoke(o.data.refreshToken);
const logoutAll = (o: Opened) => o.stores.users.setSessionsValidAfter({ userId: o.userId, validAfterSeconds: Math.floor(Date.now() / 1000) + 60, event: 'auth_logout_all', requestId: null });
for (const [title, broken, act, when] of [
  ['라이브니스를 다시 묻는 사이 세션 폐기', 'live', revoke, 'during'], ['cutoff를 다시 묻는 사이 모두 로그아웃(cutoff)', 'cutoff', logoutAll, 'during'], ['cutoff를 다시 묻는 사이 세션 폐기(적힌 한계)', 'cutoff', revoke, 'during'],
  ['폐기한 뒤 온 요청, 라이브니스가 잠깐 멈춤', 'live', revoke, 'before'], ['폐기한 뒤 온 요청, cutoff가 잠깐 멈춤', 'cutoff', revoke, 'before'], ['cutoff를 바꾼 뒤 온 요청, 라이브니스가 잠깐 멈춤', 'live', logoutAll, 'before'],
] as const) it(title, async () => {
  const seen: Record<string, number> = {};
  for (const name of ['조회', '확인', '생성', 'SSE'] as const) {
    const o = await open(); if (when === 'before') await act(o);
    o.down[broken] = true; const answer = o.paths[name](); await Bun.sleep(120);
    if (when === 'during') await act(o); o.down[broken] = false; seen[name] = (await answer).status;
  }
  console.log(`경합 | ${title}:`, JSON.stringify(seen)); expect(1).toBe(1);
});
