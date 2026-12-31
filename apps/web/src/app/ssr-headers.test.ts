import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestTrpc } from '@/app/trpc.fixture';
import { getRouter } from '@/router';

const browserRequest = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('@tanstack/react-start/server', () => ({
  getRequestHeader: (name: string) => browserRequest.headers.get(name) ?? undefined,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function headersSentToBff(received: Record<string, string>) {
  browserRequest.headers = new Headers(received);
  const sent: Request[] = [];
  vi.stubGlobal('fetch', async (...request: ConstructorParameters<typeof Request>) => {
    sent.push(new Request(...request));
    return Response.json({ result: { data: { user: null } } });
  });
  const { sessionRpc, rpcFor } = createTestTrpc();
  await sessionRpc.getCurrentUser.query();
  await rpcFor('u1').task.projects.query();
  return sent.map(({ headers }) => Object.fromEntries(headers));
}

const PASSED_ON = {
  cookie: 'tooday_access=a; tooday_refresh=r',
  'x-forwarded-for': '198.51.100.9, 203.0.113.7',
  'x-request-id': 'req-1',
  'x-amzn-trace-id': 'Root=1-67891233-abcdef012345678912345678',
};

it('SSR은 사용자 확인에도 업무 읽기에도 받은 요청의 쿠키, 클라이언트 IP 경로, 요청 id, 추적 id만 그대로 BFF로 넘긴다', async () => {
  const notPassedOn = { authorization: 'Bearer a', 'x-client': 'native', 'user-agent': 'Chrome', 'accept-language': 'ko' };
  expect(await headersSentToBff({ ...PASSED_ON, ...notPassedOn })).toEqual([PASSED_ON, PASSED_ON]);
});

it.each(Object.entries(PASSED_ON))('SSR이 넷 가운데 %s만 받았으면 나머지는 빈 값으로도 넘기지 않는다', async (name, value) => {
  const received = { [name]: value };
  expect(await headersSentToBff(received)).toEqual([received, received]);
});

describe('문서를 그릴 때 사용자를 BFF에 묻는 것은 브라우저가 문서 요청에도 인증 쿠키를 싣는 때뿐이다 (T394)', () => {
  async function resolveUserAt({ host, api }: { host: string | undefined; api: string }) {
    browserRequest.headers = new Headers(host === undefined ? {} : { host });
    vi.stubEnv('BFF_PUBLIC_URL', api);
    vi.stubEnv('BFF_INTERNAL_URL', 'http://bff:3002');
    const user = { id: 'u1', email: 'a@b.co', name: '하나' };
    const ask = vi.fn(async () => Response.json({ result: { data: { user } } }));
    vi.stubGlobal('fetch', ask);
    const { auth } = getRouter().options.context;
    const resolved = await auth.resolveUser();
    await auth.dispose();
    return { asked: ask.mock.calls.length, resolved: resolved?.id ?? null };
  }

  it.each([
    { host: 'app.example.com', api: 'https://api.example.com' },
    { host: 'example.com', api: 'https://api.example.com' },
    { host: 'api.example.com.evil.test', api: 'https://api.example.com' },
    { host: '127.0.0.1:3000', api: 'http://localhost:3002' },
  ])('웹 $host, API $api: 묻지 않고 모르는 것으로 둔다', async (request) => {
    expect(await resolveUserAt(request)).toEqual({ asked: 0, resolved: null });
  });

  it.each([
    { host: 'localhost:3000', api: 'http://localhost:3002' },
    { host: 'LOCALHOST:3000', api: 'http://localhost:3002' },
    { host: 'tooday.example.com', api: 'https://tooday.example.com:8443' },
    { host: undefined, api: 'https://api.example.com' },
  ])('웹 $host, API $api: 묻는다', async (request) => {
    expect(await resolveUserAt(request)).toEqual({ asked: 1, resolved: 'u1' });
  });
});
