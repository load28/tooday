import { it } from 'bun:test';
import { TRPC_ENDPOINT } from '@tooday/shared';
import { testConfig } from '#bff/platform/config/testing';
import { memoryStores, testApp } from '#bff/testing';

it('재기', async () => {
  const config = testConfig({ sessionCheckRetry: { everyMs: 1000, withinMs: 4000 } });
  const stores = memoryStores(config);
  let asked = 0;
  let down = false;
  const live = stores.refreshTokens.isSessionLive.bind(stores.refreshTokens);
  stores.refreshTokens.isSessionLive = async (id) => { asked += 1; if (down) { await Bun.sleep(300); throw new Error('down'); } return live(id); };
  const cutoff = stores.users.getSessionCutoff.bind(stores.users);
  let cut = 0;
  stores.users.getSessionCutoff = async (id) => { cut += 1; return cutoff(id); };
  const app = testApp({ config, ...stores });
  const call = async (p: string, input: object | undefined, h: Record<string, string> = {}, get = false) => {
    asked = 0; cut = 0; const t = performance.now();
    const res = await app.request(get ? `${TRPC_ENDPOINT}/${p}` : `${TRPC_ENDPOINT}/${p}`, get ? { headers: h } : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Client': 'native', ...h }, body: JSON.stringify(input ?? {}) });
    return { p, status: res.status, ms: Math.round(performance.now() - t), asked, cut, body: await res.json() };
  };
  const cred = { email: 'a@tooday.app', password: 'tooday-pass-123' };
  const s = (await call('auth.signup', { ...cred, name: 'a' })).body.result.data;
  const h = { Authorization: `Bearer ${s.accessToken}` };
  for (const d of [false, true]) {
    down = d;
    for (const [p, i, g] of [['pub.appConfig', undefined, true], ['auth.login', cred, false], ['auth.refresh', { refreshToken: 'x' }, false], ['auth.logout', {}, false], ['auth.getCurrentUser', undefined, true], ['task.projects', undefined, true]] as const) {
      const r = await call(p, i, h, g);
      console.log(`## down=${d} ${p} ${r.status} ${r.ms}ms live조회 ${r.asked} cutoff조회 ${r.cut}`);
    }
  }
}, 60_000);
