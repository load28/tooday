// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { TRPC_ENDPOINT, type User } from '@tooday/shared';
import { afterEach, expect, it, vi } from 'vitest';
import { IOS_NATIVE_EVENT } from '@/app/native-bridge/transport';
import { getRouter } from '@/router';
import { SessionUnavailableError } from '@/routes/-signed-in-user';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));

const USER: User = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', email: 'one@example.com', name: '하나' };
const UNAUTHORIZED = { message: '로그인이 필요합니다.', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401 } };
const answers: Record<string, object> = {
  'task.snapshot': { tasks: [], projects: [], cursor: 1 },
  'task.projects': { projects: [] },
};
const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, 'webkit');
});

class FakeEventSource extends EventTarget {
  static readonly CLOSED = 2;
  readyState = 1;
  close() {
    this.readyState = FakeEventSource.CLOSED;
  }
}

type Renew = { status: 'renewed' | 'signed-out' } | { error: { code: number; message: string } };

function openInApp(renew: Renew) {
  const session = { alive: true, stuck: false };
  const renewGate = { held: Promise.resolve() };
  const methods: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname.replace(`${TRPC_ENDPOINT}/`, '');
      if (path === 'auth.getCurrentUser') return Response.json({ result: { data: { user: session.alive ? USER : null } } });
      return session.alive
        ? Response.json({ result: { data: answers[path] } })
        : Response.json({ error: UNAUTHORIZED }, { status: 401 });
    }),
  );
  const channels: FakeEventSource[] = [];
  vi.stubGlobal(
    'EventSource',
    class extends FakeEventSource {
      constructor() {
        super();
        channels.push(this);
      }
    },
  );
  const reply = (id: string, body: object) =>
    setTimeout(() =>
      window.dispatchEvent(new CustomEvent(IOS_NATIVE_EVENT, { detail: JSON.stringify({ jsonrpc: '2.0', id, ...body }) })),
    );
  Object.assign(window, {
    webkit: {
      messageHandlers: {
        tooday: {
          postMessage: (text: string) => {
            const { id, method } = JSON.parse(text);
            methods.push(method);
            if (method === 'initialize') reply(id, { result: { protocol: 1, capabilities: ['session.renew', 'session.end'] } });
            if (method !== 'session.renew') return;
            void renewGate.held.then(() => {
              if ('status' in renew && renew.status === 'renewed' && !session.stuck) session.alive = true;
              reply(id, 'status' in renew ? { result: renew } : renew);
            });
          },
        },
      },
    },
  });
  const router = getRouter();
  const { auth, taskCacheSession } = router.options.context;
  cleanups.push(() => Promise.all([taskCacheSession.clear(), auth.dispose()]));
  return {
    router,
    session,
    openChannels: () => channels.filter((channel) => channel.readyState !== FakeEventSource.CLOSED),
    dropChannel() {
      const [channel] = channels.filter((open) => open.readyState !== FakeEventSource.CLOSED);
      channel?.close();
      channel?.dispatchEvent(new Event('error'));
    },
    renewCalls: () => methods.filter((method) => method === 'session.renew').length,
    holdRenew() {
      const gate = Promise.withResolvers<void>();
      renewGate.held = gate.promise;
      return gate.resolve;
    },
    keepSignedOut() {
      session.alive = false;
      session.stuck = true;
    },
    async open(path: string) {
      router.update({ ...router.options, history: createMemoryHistory({ initialEntries: [path] }) });
      await router.load();
    },
    arrived: () => router.state.location.pathname,
    errorAt: (routeId: string) => router.state.matches.find((match) => match.routeId === routeId)?.error,
  };
}

async function loseSessionWhileUsing(app: ReturnType<typeof openInApp>) {
  await app.open('/projects');
  expect(app.arrived()).toBe('/projects');
  app.session.alive = false;
  void app.router.navigate({ to: '/today' });
}

it('쓰던 중 세션을 잃어도 앱이 이어 주면 사용자와 데이터를 그대로 두고 남는다 (T434)', async () => {
  const app = openInApp({ status: 'renewed' });
  await loseSessionWhileUsing(app);
  await vi.waitFor(() => expect(app.renewCalls()).toBe(1));
  await vi.waitFor(() => expect(app.router.state.status).toBe('idle'));
  expect(app.arrived()).toBe('/today');
  expect(app.router.options.context.taskCacheSession.userId).toBe(USER.id);
  expect(await app.router.options.context.auth.resolveUser()).toEqual(USER);
});

it('앱이 로그아웃 상태면 데이터를 비우고 로그인 화면이 아니라 기다림으로 간다 (T434)', async () => {
  const app = openInApp({ status: 'signed-out' });
  await loseSessionWhileUsing(app);
  await vi.waitFor(() => expect(app.errorAt('/')).toBeInstanceOf(SessionUnavailableError));
  expect(app.errorAt('/')).toHaveProperty('reason', 'signed-out');
  expect(app.arrived()).toBe('/');
  expect(app.renewCalls()).toBe(1);
  expect(app.router.options.context.taskCacheSession.userId).toBeUndefined();
});

it('앱의 답을 알 수 없으면 한 번만 묻고 다시 시도 화면으로 간다 (T434)', async () => {
  const app = openInApp({ error: { code: -32000, message: 'unavailable' } });
  await loseSessionWhileUsing(app);
  await vi.waitFor(() => expect(app.errorAt('/')).toHaveProperty('reason', 'unknown'));
  expect(app.arrived()).toBe('/');
  expect(app.renewCalls()).toBe(1);
});

it('session.renew가 없다고 답하는 옛 앱이면 지금처럼 로그인 화면으로 간다 (T434)', async () => {
  const app = openInApp({ error: { code: -32601, message: 'method not found' } });
  await loseSessionWhileUsing(app);
  await vi.waitFor(() => expect(app.arrived()).toBe('/login'));
  expect(app.renewCalls()).toBe(1);
});

it('실시간 채널이 세션을 잃어도 앱이 이어 주면 채널을 다시 연다 (T434)', async () => {
  const app = openInApp({ status: 'renewed' });
  await app.open('/projects');
  await vi.waitFor(() => expect(app.openChannels()).toHaveLength(1));
  app.session.alive = false;
  app.dropChannel();
  await vi.waitFor(() => expect(app.renewCalls()).toBe(1));
  await vi.waitFor(() => expect(app.openChannels()).toHaveLength(1));
  expect(app.arrived()).toBe('/projects');
});

it('이었다는데 사용자를 다시 읽지 못하면 데이터를 비우고 다시 시도 화면으로 간다 (T434)', async () => {
  const app = openInApp({ status: 'renewed' });
  await app.open('/projects');
  app.keepSignedOut();
  void app.router.navigate({ to: '/today' });
  await vi.waitFor(() => expect(app.errorAt('/')).toHaveProperty('reason', 'unknown'));
  expect(app.renewCalls()).toBe(1);
  expect(app.router.options.context.taskCacheSession.userId).toBeUndefined();
});

it('앱의 답을 기다리는 사이 구독을 끝냈으면 이어져도 끝낸 채널은 다시 열지 않는다 (T434)', async () => {
  const app = openInApp({ status: 'renewed' });
  await app.open('/projects');
  await vi.waitFor(() => expect(app.openChannels()).toHaveLength(1));
  const answerRenew = app.holdRenew();
  app.session.alive = false;
  app.dropChannel();
  await vi.waitFor(() => expect(app.renewCalls()).toBe(1));
  await app.router.options.context.taskCacheSession.clear();
  answerRenew();
  await vi.waitFor(() => expect(app.router.state.status).toBe('idle'));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(app.openChannels()).toHaveLength(1);
});
