import { startFakeAws } from '../scripts/fake-aws.ts';
const aws = startFakeAws();
let failing = '';
const calls: string[] = [];
Bun.serve({
  port: Number(process.argv[2]),
  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === '/_/fail') { failing = searchParams.get('action') ?? ''; return new Response('ok\n'); }
    if (pathname === '/_/dump') return Response.json({
      owner: aws.ownerPasswords,
      dbOwner: aws.writesTo('tooday/production/db-owner'),
      migrate: aws.writesTo('tooday/production/bff-migrate').map((v) => new URL(JSON.parse(v).DATABASE_URL).password),
      calls: calls.splice(0),
    });
    const body = await request.text();
    const action = request.headers.get('x-amz-target')?.split('.')[1] ?? new URLSearchParams(body).get('Action') ?? '';
    if (!/^(Describe|Get|List)/.test(action)) calls.push(`${action}${body.includes('bff-migrate') ? ':bff-migrate' : body.includes('db-owner') ? ':db-owner' : ''}`);
    if (failing !== '' && `${action}${body}`.includes(failing.split('~')[0]!) && body.includes(failing.split('~')[1] ?? ''))
      return request.headers.has('x-amz-target')
        ? Response.json({ __type: 'InvalidRequestException', message: 'injected' }, { status: 400 })
        : new Response('<ErrorResponse><Error><Code>InvalidDBInstanceState</Code><Message>Database instance is not in available state.</Message></Error></ErrorResponse>', { status: 400, headers: { 'content-type': 'text/xml' } });
    return fetch(aws.url + pathname, { method: request.method, headers: request.headers, body });
  },
});
