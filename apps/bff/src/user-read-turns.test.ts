import { describe, expect, it } from 'bun:test';
import { CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, TRPC_ENDPOINT } from '@tooday/shared';
import type { BffConfig } from '#bff/platform/config';
import { testConfig } from '#bff/platform/config/testing';
import { recordingLogger } from '#bff/platform/testing';
import { memoryStores, testApp } from '#bff/testing';
import { type AppRouterDeps, createAppRouter } from '#bff/trpc/router';

const RANGE = { from: '2026-12-01', to: '2026-12-31' };
const TASK = { title: '회의', projectId: null, date: '2026-12-23', startAt: '09:00', durationMin: 30 };

function open(overrides: Partial<BffConfig> = {}) {
  const config = testConfig(overrides);
  const stores = memoryStores(config);
  const gate = Promise.withResolvers<void>();
  const held = { userId: '', running: 0, most: 0, started: 0 };

  function hold<Input extends { userId: string }, Output>(read: (input: Input) => Promise<Output>) {
    return async (input: Input): Promise<Output> => {
      if (input.userId === held.userId) {
        held.running += 1;
        held.started += 1;
        held.most = Math.max(held.most, held.running);
        await gate.promise;
        held.running -= 1;
      }
      return read(input);
    };
  }
  stores.taskSync.snapshot = hold(stores.taskSync.snapshot.bind(stores.taskSync));
  stores.taskSync.changes = hold(stores.taskSync.changes.bind(stores.taskSync));
  stores.tasks.findById = hold(stores.tasks.findById.bind(stores.tasks));
  const { logger, lines } = recordingLogger();
  const app = testApp({ config, ...stores, logger });

  async function untilRunning(count: number) {
    while (held.running < count) await Bun.sleep(1);
  }

  async function signup(name: string) {
    const response = await app.request(`${TRPC_ENDPOINT}/auth.signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND },
      body: JSON.stringify({ email: `${name}@tooday.app`, password: 'tooday-pass-123', name }),
    });
    const { data } = (await response.json()).result;
    const headers = { Authorization: `Bearer ${data.accessToken}` };
    return {
      id: data.user.id as string,
      headers,
      read: async (path: string, input?: unknown, signal?: AbortSignal): Promise<Response> => {
        const query =
          input === undefined ? '' : `${path.includes('?') ? '&' : '?'}input=${encodeURIComponent(JSON.stringify(input))}`;
        return app.request(`${TRPC_ENDPOINT}/${path}${query}`, { headers, signal });
      },
      write: async (path: string, input: unknown): Promise<Response> =>
        app.request(`${TRPC_ENDPOINT}/${path}`, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        }),
    };
  }
  return { app, gate, held, lines, signup, untilRunning };
}

const waitingAtMost = (statementTimeoutMs: number): Partial<BffConfig> => ({
  pgTimeouts: { ...testConfig().pgTimeouts, statementTimeoutMs },
});

const errorsIn = (lines: ReturnType<typeof recordingLogger>['lines']) => lines.filter(({ level }) => level === 'error');

const statuses = async (responses: Promise<Response>[]) => (await Promise.all(responses)).map(({ status }) => status);

describe('한 사용자의 조회 차례 (T289)', () => {
  it('종류가 달라도 합쳐서 둘씩 돌고, 그동안 다른 사용자의 조회와 자기 쓰기·세션 확인은 기다리지 않는다', async () => {
    const { gate, held, signup, untilRunning } = open();
    const [busy, other] = [await signup('busy'), await signup('other')];
    held.userId = busy.id;
    const crowd = [
      busy.read('task.range', RANGE),
      busy.read('task.changes', { cursor: 0 }),
      busy.read('task.byId', { id: crypto.randomUUID() }),
      busy.read('task.range', RANGE),
      busy.read('task.changes,task.range?batch=1', { 0: { cursor: 0 }, 1: RANGE }),
    ];
    await untilRunning(2);

    expect(await statuses([other.read('task.range', RANGE), other.read('task.changes', { cursor: 0 })])).toEqual([200, 200]);
    expect(await statuses([busy.write('task.create', TASK), busy.read('auth.getCurrentUser')])).toEqual([200, 200]);
    expect(held.most).toBe(2);
    gate.resolve();
    expect(await statuses(crowd)).toEqual([200, 200, 404, 200, 200]);
    expect(held.most).toBe(2);
  });

  it('함께 도는 수는 readsPerUser가 정한다', async () => {
    const { gate, held, signup, untilRunning } = open({ readsPerUser: 3 });
    const busy = await signup('busy');
    held.userId = busy.id;
    const crowd = Array.from({ length: 5 }, () => busy.read('task.range', RANGE));
    await untilRunning(3);
    await busy.read('auth.getCurrentUser');
    expect(held.most).toBe(3);
    gate.resolve();
    expect(await statuses(crowd)).toEqual(Array(5).fill(200));
  });

  it('차례를 문장 상한까지 얻지 못하면 503과 Retry-After로 답하고 읽지 않는다', async () => {
    const { gate, held, signup, untilRunning } = open(waitingAtMost(30));
    const busy = await signup('busy');
    held.userId = busy.id;
    const running = [busy.read('task.range', RANGE), busy.read('task.range', RANGE)];
    await untilRunning(2);
    const late = await busy.read('task.range', RANGE);
    expect(late.status).toBe(503);
    expect(late.headers.get('retry-after')).toBe('1');
    gate.resolve();
    expect(await statuses(running)).toEqual([200, 200]);
    expect(held.most).toBe(2);
  });

  it('차례를 기다리다 끊긴 조회는 읽지 않고 빠지고, 서버 오류로 남기지 않는다 (T302)', async () => {
    const { gate, held, lines, signup, untilRunning } = open({ readsPerUser: 1 });
    const busy = await signup('busy');
    held.userId = busy.id;
    const running = busy.read('task.range', RANGE);
    await untilRunning(1);
    const left = new AbortController();
    const abandoned = busy.read('task.range', RANGE, left.signal);
    const next = busy.read('task.range', RANGE);
    await busy.read('auth.getCurrentUser');
    left.abort();
    expect((await abandoned).status).toBe(499);
    gate.resolve();
    expect(await statuses([running, next])).toEqual([200, 200]);
    expect(held.started).toBe(2);
    expect(errorsIn(lines)).toEqual([]);
  });

  it('끊긴 배치에서 이미 도는 조회는 끝까지 읽어 제 결과로 끝나고, 기다리던 조회만 빠진다 (T302)', async () => {
    const { gate, held, lines, signup, untilRunning } = open({ readsPerUser: 1 });
    const busy = await signup('busy');
    held.userId = busy.id;
    const left = new AbortController();
    const batch = busy.read(
      'task.byId,task.changes,task.range?batch=1',
      { 0: { id: crypto.randomUUID() }, 1: { cursor: 0 }, 2: RANGE },
      left.signal,
    );
    await untilRunning(1);
    const next = busy.read('task.changes', { cursor: 0 });
    await busy.read('auth.getCurrentUser');
    left.abort();
    gate.resolve();
    const answers: { error?: { data: { httpStatus: number } } }[] = await (await batch).json();
    expect(answers.map(({ error }) => error?.data.httpStatus)).toEqual([404, 499, 499]);
    expect((await next).status).toBe(200);
    expect(held.started).toBe(2);
    expect(errorsIn(lines)).toEqual([]);
  });

  it('도는 중에 끊긴 조회가 자기 AbortError로 실패하면 서버 오류로 남긴다 (T302)', async () => {
    const { gate, held, lines, signup, untilRunning } = open({ readsPerUser: 1 });
    const busy = await signup('busy');
    held.userId = busy.id;
    const left = new AbortController();
    const running = busy.read('task.range', RANGE, left.signal);
    await untilRunning(1);
    left.abort();
    gate.reject(new DOMException('조회 실패', 'AbortError'));
    expect((await running).status).toBe(500);
    expect(errorsIn(lines).map(({ message }) => message)).toEqual(['trpc_internal_error']);
  });

  it('클라이언트가 연결을 끊으면 기다리던 조회가 499로 빠진다 (T302)', async () => {
    const { app, gate, held, lines, signup, untilRunning } = open({ readsPerUser: 1, logRequests: true });
    const busy = await signup('busy');
    held.userId = busy.id;
    let arrived = 0;
    const server = Bun.serve({
      port: 0,
      fetch: (request) => {
        arrived += 1;
        return app.fetch(request);
      },
    });
    const abandonedCount = () => lines.filter(({ message, fields }) => message === 'request' && fields?.status === 499).length;
    try {
      const read = (signal?: AbortSignal) =>
        fetch(new URL(`${TRPC_ENDPOINT}/task.changes?input=${encodeURIComponent('{"cursor":0}')}`, server.url), {
          headers: busy.headers,
          signal,
        });
      const running = read();
      await untilRunning(1);
      const left = new AbortController();
      const abandoned = Promise.allSettled(Array.from({ length: 5 }, () => read(left.signal)));
      while (arrived < 6) await Bun.sleep(1);
      left.abort();
      await abandoned;
      while (abandonedCount() < 5) await Bun.sleep(1);
      gate.resolve();
      expect(await statuses([running, read()])).toEqual([200, 200]);
      expect(held.started).toBe(2);
      expect(errorsIn(lines)).toEqual([]);
    } finally {
      await server.stop(true);
    }
  });

  it('요청 한도를 먼저 세어, 한도를 넘긴 조회는 차례를 기다리지 않고 429를 받는다', async () => {
    const { rateLimits } = testConfig();
    const { gate, held, signup, untilRunning } = open({
      ...waitingAtMost(30),
      readsPerUser: 1,
      rateLimits: { ...rateLimits, trpcUser: { limit: 2, windowMs: 60_000 } },
    });
    const busy = await signup('busy');
    held.userId = busy.id;
    const running = busy.read('task.range', RANGE);
    await untilRunning(1);
    const waited = await busy.read('task.range', RANGE);
    const overLimit = await busy.read('task.range', RANGE);
    expect([waited.status, overLimit.status]).toEqual([503, 429]);
    gate.resolve();
    expect((await running).status).toBe(200);
  });

  it('라우터의 모든 조회 가운데 차례를 서지 않는 것은 세션 확인과 공개 조회뿐이다', async () => {
    const { gate, held, signup, untilRunning } = open({ ...waitingAtMost(1), readsPerUser: 1 });
    const busy = await signup('busy');
    held.userId = busy.id;
    const running = busy.read('task.range', RANGE);
    await untilRunning(1);
    const procedures = createAppRouter({} as AppRouterDeps)._def.procedures as unknown as Record<
      string,
      { _def: { type: string } }
    >;
    const queries = Object.keys(procedures).filter((path) => procedures[path]?._def.type === 'query');
    const answers = await Promise.all(queries.map(async (path) => ({ path, status: (await busy.read(path)).status })));
    expect(answers.filter(({ status }) => status !== 503)).toEqual([
      { path: 'pub.appConfig', status: 200 },
      { path: 'auth.getCurrentUser', status: 200 },
    ]);
    gate.resolve();
    expect((await running).status).toBe(200);
  });
});
