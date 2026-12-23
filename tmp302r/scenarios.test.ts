import { describe, expect, it } from 'bun:test';
import { PROJECT_COLORS, CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, TRPC_ENDPOINT } from '@tooday/shared';
import type { BffConfig } from '#bff/platform/config';
import { testConfig } from '#bff/platform/config/testing';
import { recordingLogger } from '#bff/platform/testing';
import { memoryStores, testApp } from '#bff/testing';

const slowed = <T extends object>(target: T, on: { slow: boolean }): T =>
  new Proxy(target, {
    get(t, key) {
      const value = Reflect.get(t, key, t);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        const result = value.apply(t, args);
        return on.slow && result instanceof Promise ? result.then(async (x: unknown) => (await Bun.sleep(25), x)) : result;
      };
    },
  });

function open(overrides: Partial<BffConfig> = {}) {
  const config = testConfig({ logRequests: true, ...overrides });
  const on = { slow: false };
  const s = memoryStores(config);
  const stores = { ...s, users: slowed(s.users, on), refreshTokens: slowed(s.refreshTokens, on), projects: slowed(s.projects, on) };
  const { logger, lines } = recordingLogger();
  const app = testApp({ config, ...stores, logger });
  let arrived = 0;
  const server = Bun.serve({ port: 0, fetch: (r) => { arrived++; return app.fetch(r); } });
  const post = (path: string, input: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) =>
    fetch(new URL(`${TRPC_ENDPOINT}/${path}`, server.url), { method: 'POST', signal, body: JSON.stringify(input), headers: { 'Content-Type': 'application/json', [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND, ...headers } });
  const logged = (path: string) => lines.filter((l) => l.message === 'request' && l.fields?.path === `${TRPC_ENDPOINT}/${path}`).map((l) => l.fields?.status);
  const cut = async (path: string, input: unknown, headers: Record<string, string> = {}) => {
    const c = new AbortController();
    const before = logged(path).length, from = arrived;
    on.slow = true;
    const p = post(path, input, headers, c.signal).then(() => 'answered', (e) => e.name);
    while (arrived === from) await Bun.sleep(1);
    await Bun.sleep(8);
    c.abort();
    expect(await p).toBe('AbortError');
    expect(logged(path).length).toBe(before);
    while (logged(path).length === before) await Bun.sleep(1);
    on.slow = false;
    return logged(path).at(-1);
  };
  const errors = () => lines.filter((l) => l.level === 'error');
  return { app, server, stores: s, post, cut, lines, errors, config };
}
const pw = `p-${crypto.randomUUID()}`, pw2 = `q-${crypto.randomUUID()}`;
const data = async (r: Response) => (await r.json()).result.data;

describe('끊긴 쓰기는 끝까지', () => {
  it('가입·로그인·갱신·비밀번호 변경·로그아웃·탈퇴', async () => {
    const o = open();
    const email = 'a@tooday.app';
    expect(await o.cut('auth.signup', { email, password: pw, name: 'a' })).toBe(200);
    expect(await o.stores.users.verifyCredentials({ email, password: pw })).not.toBeNull();
    expect(await o.cut('auth.login', { email, password: pw })).toBe(200);
    const first = await data(await o.post('auth.login', { email, password: pw }));
    expect(await o.cut('auth.refresh', { refreshToken: first.refreshToken })).toBe(200);
    const auth = { Authorization: `Bearer ${first.accessToken}` };
    expect(await o.cut('task.createProject', { id: crypto.randomUUID(), name: '끊긴 프로젝트', color: PROJECT_COLORS[0] }, auth)).toBe(200);
    expect(await o.cut('auth.changePassword', { currentPassword: pw, newPassword: pw2 }, auth)).toBe(200);
    expect(await o.stores.users.verifyCredentials({ email, password: pw2 })).not.toBeNull();
    const again = await data(await o.post('auth.login', { email, password: pw2 }));
    expect(await o.cut('auth.logout', { refreshToken: again.refreshToken })).toBe(200);
    expect((await o.post('auth.refresh', { refreshToken: again.refreshToken })).status).toBe(401);
    const last = await data(await o.post('auth.login', { email, password: pw2 }));
    expect(await o.cut('auth.deleteAccount', { password: pw2 }, { Authorization: `Bearer ${last.accessToken}` })).toBe(200);
    expect(await o.stores.users.verifyCredentials({ email, password: pw2 })).toBeNull();
    expect(o.errors()).toEqual([]);
    await o.server.stop(true);
  });
});

const get = (o: ReturnType<typeof open>, path: string, input: unknown, headers: Record<string, string>, signal?: AbortSignal) =>
  o.app.request(`${TRPC_ENDPOINT}/${path}?input=${encodeURIComponent(JSON.stringify(input))}`, { headers, signal });

describe('조회', () => {
  it('이미 끊긴 채 온 조회도 한도를 센다', async () => {
    const o = open({ rateLimits: { ...testConfig().rateLimits, trpcUser: { limit: 5, windowMs: 60_000 } } });
    const u = await data(await o.post('auth.signup', { email: 'b@tooday.app', password: pw, name: 'b' }));
    const h = { Authorization: `Bearer ${u.accessToken}` };
    const seen: number[] = [];
    for (let i = 0; i < 7; i++) seen.push((await get(o, 'task.changes', { cursor: 0 }, h, AbortSignal.abort())).status);
    expect(seen).toEqual([499, 499, 499, 499, 499, 429, 429]);
    expect((await get(o, 'task.changes', { cursor: 0 }, h)).status).toBe(429);
    expect(o.errors()).toEqual([]);
    await o.server.stop(true);
  });

  for (const [name, make] of [['Error', () => new Error('고장')], ['다른 AbortError', () => new DOMException('드라이버', 'AbortError')]] as const)
    it(`도는 중 끊긴 뒤 난 진짜 오류는 500과 오류 로그로 남는다: ${name}`, async () => {
      const o = open({ readsPerUser: 1 });
      const gate = Promise.withResolvers<void>();
      let running = 0;
      o.stores.taskSync.changes = async () => { running++; await gate.promise; throw make(); };
      const u = await data(await o.post('auth.signup', { email: 'c@tooday.app', password: pw, name: 'c' }));
      const c = new AbortController();
      const p = get(o, 'task.changes', { cursor: 0 }, { Authorization: `Bearer ${u.accessToken}` }, c.signal);
      while (!running) await Bun.sleep(1);
      c.abort();
      gate.resolve();
      expect((await p).status).toBe(500);
      expect(o.errors().map((l) => l.message)).toEqual(['trpc_internal_error']);
      await o.server.stop(true);
    });

  it('끊긴 것과 상관없는 오류(없는 업무 404, 잘못된 입력 400, 없는 경로 404)는 그대로다', async () => {
    const o = open();
    const u = await data(await o.post('auth.signup', { email: 'd@tooday.app', password: pw, name: 'd' }));
    const h = { Authorization: `Bearer ${u.accessToken}` };
    expect((await get(o, 'task.byId', { id: crypto.randomUUID() }, h)).status).toBe(404);
    expect((await get(o, 'task.byId', { id: 3 }, h)).status).toBe(400);
    expect((await get(o, 'task.none', {}, h)).status).toBe(404);
    expect((await get(o, 'task.changes', { cursor: 0 }, {}, AbortSignal.abort())).status).toBe(401);
    await o.server.stop(true);
  });

  it('서버를 강제로 멈추면 줄에 선 조회는 읽지 않고 빠진다', async () => {
    const o = open({ readsPerUser: 1 });
    const gate = Promise.withResolvers<void>();
    let reads = 0;
    o.stores.taskSync.changes = async () => { reads++; await gate.promise; throw new Error('끝'); };
    const u = await data(await o.post('auth.signup', { email: 'e@tooday.app', password: pw, name: 'e' }));
    const url = new URL(`${TRPC_ENDPOINT}/task.changes?input=${encodeURIComponent('{"cursor":0}')}`, o.server.url);
    const all = Promise.allSettled(Array.from({ length: 4 }, () => fetch(url, { headers: { Authorization: `Bearer ${u.accessToken}` } })));
    while (!reads) await Bun.sleep(1);
    await Bun.sleep(50);
    await o.server.stop(true);
    await all;
    await Bun.sleep(50);
    gate.resolve();
    await Bun.sleep(50);
    console.log('강제 종료 뒤', { reads, status: o.lines.filter((l) => l.message === 'request' && String(l.fields?.path).includes('changes')).map((l) => l.fields?.status) });
    expect(reads).toBe(1);
  });
});
