import { afterEach, expect, it, vi } from 'vitest';
import { createTestTrpc } from '@/app/trpc.fixture';

const browserRequest = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('@tanstack/react-start/server', () => ({
  getRequestHeader: (name: string) => browserRequest.headers.get(name) ?? undefined,
}));

afterEach(() => {
  vi.unstubAllGlobals();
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
