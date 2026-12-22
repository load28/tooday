import { startFakeAws } from '../scripts/fake-aws.ts';

const aws = startFakeAws();
let failing: readonly string[] = [];
const calls: string[] = [];
const refused = (json: boolean) =>
  json
    ? Response.json({ __type: 'InvalidRequestException', message: 'injected' }, { status: 400 })
    : new Response('<ErrorResponse><Error><Code>InvalidDBInstanceState</Code><Message>injected</Message></Error></ErrorResponse>', { status: 400, headers: { 'content-type': 'text/xml' } });
Bun.serve({
  port: 4600,
  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === '/_/fail') { failing = (searchParams.get('action') ?? '').split('~').filter(Boolean); return new Response('ok'); }
    if (pathname === '/_/dump')
      return Response.json({
        rds: aws.ownerPasswords,
        dbOwner: aws.writesTo('tooday/production/db-owner'),
        migrate: aws.writesTo('tooday/production/bff-migrate').map((value) => new URL(JSON.parse(value).DATABASE_URL).password),
        calls: calls.splice(0),
      });
    const body = await request.text();
    const json = request.headers.has('x-amz-target');
    const action = request.headers.get('x-amz-target')?.split('.')[1] ?? new URLSearchParams(body).get('Action') ?? '';
    const refuse = failing.length > 0 && action === failing[0] && body.includes(failing[1] ?? '');
    const target = ['bff-migrate', 'db-owner'].find((name) => body.includes(name)) ?? '';
    const password = body.includes('MasterUserPassword') ? '+password' : '';
    if (!/^(Describe|Get|List)/.test(action)) calls.push(`${action}${target && `:${target}`}${password}${refuse ? '(REFUSED)' : ''}`);
    return refuse ? refused(json) : fetch(aws.url + pathname, { method: request.method, headers: request.headers, body });
  },
});
