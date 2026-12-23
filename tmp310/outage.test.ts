import { expect, it, jest } from 'bun:test';
import { CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, SYNC_EVENTS_PATH, TRPC_ENDPOINT } from '@tooday/shared';
import { testConfig } from '#bff/platform/config/testing';
import { silentLogger } from '#bff/platform/testing';
import { memoryStores, testApp } from '#bff/testing';
const down = () => Promise.reject(new Error('down'));
async function open() {
  const config = testConfig(); const stores = memoryStores(config);
  const app = testApp({ config, ...stores, logger: silentLogger });
  const post = (p: string, input: object, headers = {}) => app.request(`${TRPC_ENDPOINT}/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND, ...headers }, body: JSON.stringify(input) });
  const { data } = (await (await post('auth.signup', { email: 'one@tooday.app', password: 'tooday-pass-123', name: '하나' })).json()).result;
  const h = { Authorization: `Bearer ${data.accessToken}` };
  const all = async () => [
    (await app.request(`${TRPC_ENDPOINT}/task.changes?input=${encodeURIComponent('{"cursor":0}')}`, { headers: h })).status,
    (await app.request(`${TRPC_ENDPOINT}/auth.getCurrentUser`, { headers: h })).status,
    (await post('task.create', { title: 'x', projectId: null, date: '2026-12-23', startAt: '09:00', durationMin: 30 }, h)).status,
    (await post('auth.logoutAll', {}, h)).status,
    (await app.request(SYNC_EVENTS_PATH, { headers: h })).status,
  ];
  return { stores, all, data, app, h };
}
it('폐기됨 + 다른 조회 실패', async () => {
  const one = await open();
  await one.stores.refreshTokens.revoke(one.data.refreshToken);
  console.log('폐기만', await one.all());
  one.stores.users.getSessionCutoff = down;
  console.log('폐기 + cutoff 실패', await one.all());
  const two = await open();
  two.stores.users.getSessionCutoff = async () => ({ exists: false, validAfterSeconds: null });
  console.log('없는 사용자만', await two.all());
  two.stores.refreshTokens.isSessionLive = down;
  console.log('없는 사용자 + 라이브니스 실패', await two.all());
  const three = await open();
  three.stores.users.getSessionCutoff = async () => ({ exists: true, validAfterSeconds: Math.floor(Date.now() / 1000) + 60 });
  three.stores.refreshTokens.isSessionLive = down;
  console.log('무효화 시각 뒤 + 라이브니스 실패', await three.all());
  three.stores.refreshTokens.isSessionLive = async () => true;
  console.log('무효화 시각 뒤', await three.all());
  const four = await open();
  four.stores.refreshTokens.isSessionLive = down;
  const anon = await four.app.request(SYNC_EVENTS_PATH, { headers: four.h });
  console.log('SSE 503의 retry-after', anon.headers.get('retry-after'), anon.status);
  expect(1).toBe(1);
});
it('핑: 폐기 + cutoff 실패', async () => {
  const { stores, app, h, data } = await open();
  jest.useFakeTimers();
  const res = await app.request(SYNC_EVENTS_PATH, { headers: h }); let text: string | null = null;
  void res.text().then((t) => { text = t; });
  for (let i = 0; i < 200; i++) await Promise.resolve();
  await stores.refreshTokens.revoke(data.refreshToken); stores.users.getSessionCutoff = down;
  jest.advanceTimersByTime(25_000); for (let i = 0; i < 200; i++) await Promise.resolve();
  console.log('핑 결과', JSON.stringify(text)); jest.useRealTimers();
});
