import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { inspect } from 'node:util';
import type { AppRouter } from '@tooday/bff';
import { createTRPCClient, httpLink } from '@trpc/client';
import { afterEach, expect, it, vi } from 'vitest';
import { createTrpc } from '@/app/trpc';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const show = (value: unknown) => inspect(value, { depth: null, showHidden: true, getters: true });
const thrown = (call: Promise<unknown>) =>
  Promise.race([
    call.then(
      () => 'OK',
      (error: unknown) => error,
    ),
    new Promise((resolve) => setTimeout(() => resolve('NOT SETTLED in 1s'), 1000)),
  ]);

it('probe', async () => {
  const cases: [string, number, string][] = [
    ['bff errorResponse 403', 403, '{"error":{"code":"FORBIDDEN_ORIGIN","message":"bff-message"}}'],
    ['bff errorResponse 500', 500, '{"error":{"code":"INTERNAL_ERROR","message":"bff-message"}}'],
    ['foreign json 503', 503, '{"message":"proxy-message"}'],
    ['html 502', 502, '<html>proxy</html>'],
    ['trpc 500', 500, '{"error":{"message":"bff-message","code":-32603,"data":{"code":"INTERNAL_SERVER_ERROR","httpStatus":500,"path":"task.projects"}}}'],
  ];
  const lines: string[] = [`node ${process.version} window ${typeof window}`];
  for (const [name, status, body] of cases) {
    const server = createServer((_q, r) => {
      r.writeHead(status, { 'content-type': 'application/json', 'x-request-id': 'request-id-sample' });
      r.end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    vi.stubEnv('BFF_INTERNAL_URL', url);
    const plain = createTRPCClient<AppRouter>({ links: [httpLink({ url: `${url}/trpc` })] });
    for (const [kind, client] of [['before', plain], ['after', createTrpc().rpc]] as const) {
      const error = await thrown(client.task.projects.query());
      const text = show(error);
      lines.push(`${name} | ${kind} | meta=${kind === 'after' ? JSON.stringify((error as { meta?: unknown }).meta) : '-'} | message=${(error as Error).message} | status ${text.includes(`status: ${status}`) || text.includes(`httpStatus: ${status}`)} | requestId ${text.includes('request-id-sample')} | bffCode ${/FORBIDDEN_ORIGIN|INTERNAL_ERROR/.test(text)}`);
    }
    server.closeAllConnections();
    server.close();
  }
  vi.stubEnv('BFF_INTERNAL_URL', 'http://localhost:45999');
  lines.push(`localhost refused | after | ${show(await thrown(createTrpc().rpc.task.projects.query())).replace(/\n/g, ' ').slice(-260)}`);
  const cyclic = new Error('a');
  cyclic.cause = cyclic;
  vi.stubGlobal('fetch', () => Promise.reject(cyclic));
  lines.push(`cyclic cause | after | ${show(await thrown(createTrpc().rpc.task.projects.query())).replace(/\n/g, ' ').slice(-200)}`);
  vi.stubGlobal('fetch', () => Promise.reject('mark-string'));
  lines.push(`string reject | after | ${show(await thrown(createTrpc().rpc.task.projects.query())).split('\n')[0]}`);
  console.log(`PROBE\n${lines.join('\n')}\nPROBE END`);
  expect(lines.length).toBeGreaterThan(5);
}, 30_000);
