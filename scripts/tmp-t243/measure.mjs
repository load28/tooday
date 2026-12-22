import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';

const mark = (name) => ['MARK', name, '0123456789'].join('');
const MARKS = {
  accessCookie: mark('ACCESSCOOKIE'),
  refreshCookie: mark('REFRESHCOOKIE'),
  bearer: mark('BEARER'),
  setCookie: mark('SETCOOKIE'),
  password: mark('PASSWORD-one-'),
  password2: mark('PASSWORD-two-'),
  email: 'markemail@example.com',
  emailPrefix: 'markem',
  dbPassword: mark('DB'),
  redisPassword: mark('REDIS'),
  title: 'MARKTITLE',
  requesterText: mark('REQUESTERTEXT'),
  configText: mark('CONFIGTEXT'),
  controlRender: 'MARKCONTROL render',
  controlBff: 'MARKCONTROL INTERNAL_SERVER_ERROR',
  controlRequestId: 'req-control-0001',
  controlStatus403: 'httpStatus: 403',
  controlStatus500: 'httpStatus: 500',
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sh = (...args) => execFileSync(args[0], args.slice(1), { encoding: 'utf8' });
const summary = [];
const VARIANT = process.env.VARIANT;
const pages = [];
const NEW_LINE_KEYS = new Set(['level', 'time', 'message', 'routeId', 'failedRouteId', 'field_message', 'stack', 'httpStatus', 'requestId', 'causes']);
const failures = [];
const newLines = [];
const LINE_MARKS = {
  taskId: 'c0a8012e-0000-4000-8000-000000000001',
  userId: '7f0c9d2e-6d8a-4d7a-9f50-0d5a5f0b1c11',
  userName: mark('USERNAME'),
  projectId: 'MARKPROJECTID',
  taskIdText: 'MARKTASKID',
  query: 'email=',
  bff: '127.0.0.1',
  cookieName: '__Host-',
  publicHost: 'example.com',
};
let expected500 = 0;
let expectedJson500 = 0;
const normalize = (text) => text
  .replaceAll(/nonce-[A-Za-z0-9+/=_-]+/g, 'nonce-N')
  .replaceAll(/nonce(=|:|\\?":\\?|" content=|&quot;:&quot;)"?[A-Za-z0-9+/=_-]{16,}/g, 'nonce=N')
  .replaceAll(/content="[A-Za-z0-9+/=]{20,}"/g, 'content=N')
  .replaceAll(/\b1[6-9]\d{11}\b/g, 'TIME')
  .replaceAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'UUID')
  .replaceAll(/(\/assets\/[A-Za-z0-9_.$-]+?)-[A-Za-z0-9_-]{8}\.(js|css|woff2)/g, '$1-H.$2');
function keep(area, label, path, { status, headers = {}, body = '' }) {
  const { date, 'content-length': _length, ...rest } = headers;
  const html = String(headers['content-type'] ?? '').includes('text/html');
  if (status === 500 && html) expected500 += 1;
  else if (status === 500) expectedJson500 += 1;
  pages.push({ key: `${area} | ${label} | ${path}`, status, headers: normalize(JSON.stringify(rest)), body: normalize(body) });
}
function checkNewLines(label, text) {
  const lines = text.split('\n').filter((line) => line.includes('ssr_route_failed'));
  const all = { ...MARKS, ...LINE_MARKS };
  for (const line of lines) {
    let record;
    try { record = JSON.parse(line); } catch { failures.push(`${label}: not one JSON line`); continue; }
    newLines.push(record);
    const extra = Object.keys(record).filter((key) => !NEW_LINE_KEYS.has(key));
    if (extra.length > 0) failures.push(`${label}: extra keys ${extra}`);
    const isControl = (key) => key.startsWith('control');
    const found = Object.entries(all).filter(([key, value]) => !isControl(key) && line.includes(value)).map(([key]) => key);
    const cut = (line.match(/MARK[A-Za-z0-9-]*/g) ?? []).filter((token) => !token.startsWith('MARKCONTROL'));
    if (found.length > 0 || cut.length > 0) failures.push(`${label}: NEW LINE HOLDS ${found} ${cut.length} ${record.routeId}`);
  }
  const want = VARIANT === 'head' ? expected500 : 0;
  console.log(`COUNT | ${label} | html500=${expected500} json500=${expectedJson500} new=${lines.length} ${lines.length === want ? 'ok' : 'MISMATCH'}`);
  if (lines.length !== want) failures.push(`${label}: ${lines.length} new lines for ${expected500} HTML 500`);
  expected500 = 0;
  expectedJson500 = 0;
}
const ALLOWED_NAMES = ['REQUESTERTEXT', 'CONFIGTEXT', 'CONTROL', 'TASKID', 'PROJECTID'].map((name) => `MARK${name}`);
const SENSITIVE_NAMES = ['ACCESSCOOKIE', 'REFRESHCOOKIE', 'BEARER', 'SETCOOKIE', 'PASSWORD', 'DB', 'REDIS', 'JWT', 'EMAILHASH', 'TITLE'].map((name) => `MARK${name}`);
const isAllowedToken = (token) => ALLOWED_NAMES.some((name) => token.startsWith(name) || (name.startsWith(token) && !SENSITIVE_NAMES.some((other) => other.startsWith(token))));
const cutMarks = (text) => [
  ...new Set((text.match(/MARK[A-Za-z0-9-]*/g) ?? []).filter((token) => !isAllowedToken(token)).map((token) => `cut:${token}`)),
  ...(/eyJ[A-Za-z0-9_-]{5,}/.test(text) ? ['cut:tokenLike'] : []),
];

function containerLog(name) {
  const { stdout, stderr } = spawnSync('docker', ['logs', name], { encoding: 'utf8', maxBuffer: 1 << 28 });
  return { stdout, stderr };
}
const seen = new Map();
async function logsSince(name) {
  await sleep(700);
  const { stdout, stderr } = containerLog(name);
  const before = seen.get(name) ?? { o: 0, e: 0 };
  seen.set(name, { o: stdout.length, e: stderr.length });
  return stdout.slice(before.o) + stderr.slice(before.e);
}
async function report(area, label, container, extraMarks = {}) {
  const text = await logsSince(container);
  if (area === 'web') checkNewLines(label, text);
  const all = { ...MARKS, ...extraMarks };
  const found = Object.entries(all).filter(([, value]) => text.includes(value)).map(([key]) => key).concat(cutMarks(text));
  summary.push({ area, label, lines: text.split('\n').filter(Boolean).length, found });
  console.log(`\n### [${area}] ${label} — lines=${text.split('\n').filter(Boolean).length} found=${JSON.stringify(found)}`);
  console.log(text.split('\n').slice(0, 45).map((line) => `    ${line.slice(0, 600)}`).join('\n'));
}
function request({ port, method = 'GET', path, headers = {}, body, abortAfter }) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
      res.on('error', (error) => resolve({ status: `res ${error.code}` }));
    });
    req.on('error', (error) => resolve({ status: `req ${error.code}` }));
    if (abortAfter) setTimeout(() => { req.destroy(); resolve({ status: 'aborted' }); }, abortAfter);
    req.end(body);
  });
}
function raw(port, text, wait = 800) {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write(text));
    let got = '';
    socket.on('data', (chunk) => { got += chunk; });
    socket.on('error', () => {});
    setTimeout(() => { socket.destroy(); resolve(got.split('\r\n')[0]); }, wait);
  });
}

const COOKIE = `__Host-tooday_at=${MARKS.accessCookie}; __Host-tooday_rt=${MARKS.refreshCookie}`;
const SECRET_QUERY = `email=${MARKS.email}&password=${MARKS.password}&token=${MARKS.bearer}`;
const webHeaders = { cookie: COOKIE, authorization: `Bearer ${MARKS.bearer}`, host: 'app.example.com', 'accept-language': 'ko', 'x-forwarded-for': '203.0.113.9' };
const USER = { id: '7f0c9d2e-6d8a-4d7a-9f50-0d5a5f0b1c11', email: MARKS.email, name: LINE_MARKS.userName };
const TASK = { id: 'c0a8012e-0000-4000-8000-000000000001', projectId: null, title: MARKS.title, date: '2026-12-22', startAt: '09:00', durationMin: 30, status: 'todo', version: 1 };
const PATHS = ['/', '/login', '/signup', '/today', '/projects', '/projects/MARKPROJECTID', `/tasks/${TASK.id}`, '/tasks/new', '/insights', '/settings', '/nope', '/t239-render', '/t239-loader', '/t239-rethrow', '/t239-head', '/t243-stack', '/t243-circular', '/t243-cause', '/t243-search'];

let behave = () => ({ kind: 'user' });
const secretHeaders = { 'set-cookie': [`__Host-tooday_at=${MARKS.setCookie}; Path=/; Secure; HttpOnly`, `__Host-tooday_rt=${MARKS.setCookie}; Path=/; Secure; HttpOnly`], 'content-type': 'application/json', 'x-request-id': MARKS.controlRequestId };
const fake = http.createServer((req, res) => {
  const procedure = req.url.split('?')[0].replace('/trpc/', '');
  const send = (status, body, headers = secretHeaders) => { res.writeHead(status, headers); res.end(body); };
  const ok = (data) => JSON.stringify({ result: { data } });
  const failure = (code, httpStatus, num) => JSON.stringify({ error: { message: `MARKCONTROL ${code}`, code: num, data: { code, httpStatus, path: procedure } } });
  const kind = behave(procedure);
  if (kind === 'destroy') return req.socket.destroy();
  if (kind === 'hang') return;
  if (kind === '500') return send(500, failure('INTERNAL_SERVER_ERROR', 500, -32603));
  if (kind === '401') return send(401, failure('UNAUTHORIZED', 401, -32001));
  if (kind === '429') return send(429, failure('TOO_MANY_REQUESTS', 429, -32029));
  if (kind === 'html') return send(502, `<html>${MARKS.email} ${MARKS.setCookie}</html>`, { ...secretHeaders, 'content-type': 'text/html' });
  if (kind === 'truncated') return send(200, ok({ user: USER }).slice(0, -8));
  if (kind === 'leading-text') return send(200, `${MARKS.email} ${MARKS.setCookie}`);
  if (kind === 'empty') return send(200, '');
  if (kind === 'half-body') { res.writeHead(200, { ...secretHeaders, 'content-length': 5000 }); res.write(`{"result":{"data":{"user":{"email":"${MARKS.email}"`); return setTimeout(() => req.socket.destroy(), 50); }
  if (kind === 'wrong-shape') return send(200, ok(procedure === 'auth.getCurrentUser' ? { user: { ...USER, id: 5, email: { value: MARKS.email } } } : { tasks: [{ ...TASK, title: { value: MARKS.title } }], projects: 'x', cursor: 'x' }));
  if (kind === 'wrong-row') return send(200, ok({ tasks: [{ ...TASK, status: MARKS.title, date: MARKS.email, title: MARKS.title }], projects: [{ id: 'p', name: 5, color: MARKS.email }], cursor: 1 }));
  if (kind === 'bad-location') return send(302, '', { ...secretHeaders, location: `http://[${MARKS.setCookie}` });
  if (kind === 'error-object') return send(500, JSON.stringify({ error: { code: 1, message: { text: MARKS.email } } }));
  if (kind === 'foreign-error') return send(403, JSON.stringify({ error: { code: 403, message: MARKS.email } }));
  if (kind === 'bff-403') return send(403, JSON.stringify({ error: { code: 'FORBIDDEN_ORIGIN', message: MARKS.email } }));
  if (kind === 'bff-500') return send(500, JSON.stringify({ error: { code: 'INTERNAL', message: MARKS.email } }));
  if (kind === 'null') return send(200, ok(null));
  if (kind === 'redirect') return send(302, '', { ...secretHeaders, location: `http://127.0.0.1:1/?password=${MARKS.password}` });
  if (procedure === 'auth.getCurrentUser') return send(200, ok({ user: kind === 'anonymous' ? null : USER }));
  if (procedure === 'task.snapshot') return send(200, ok({ tasks: [TASK], projects: [{ id: 'MARKPROJECTID', name: MARKS.title, color: 'blue' }], cursor: 1 }));
  if (procedure === 'task.projects') return send(200, ok({ projects: [] }));
  return send(200, ok({}));
});
const listen = () => new Promise((resolve) => fake.listen(4002, '127.0.0.1', resolve));
const close = () => new Promise((resolve) => { fake.close(resolve); fake.closeAllConnections(); });

function startWeb(name, port, bffUrl) {
  sh('docker', 'run', '-d', '--name', name, '--network', 'host', '--read-only', '--tmpfs', '/tmp', '-e', `PORT=${port}`, '-e', 'HOST=0.0.0.0', '-e', 'BFF_PUBLIC_URL=https://api.example.com', '-e', `BFF_INTERNAL_URL=${bffUrl}`, `web-${VARIANT}`);
}
async function waitFor(port, path) {
  for (let i = 0; i < 60; i += 1) { if ((await request({ port, path })).status === 200) return; await sleep(500); }
  throw new Error(`port ${port} not ready`);
}

async function measureWeb() {
  startWeb('web1', 3100, 'http://127.0.0.1:4002');
  await waitFor(3100, '/robots.txt');
  await report('web', 'start', 'web1');
  const visit = async (label, options = {}) => {
    const statuses = [];
    const htmlErrors = new Set();
    for (const path of PATHS) {
      const response = await request({ port: 3100, path: `${path}?${SECRET_QUERY}`, headers: webHeaders, ...options });
      const { status, body = '' } = response;
      keep('web', label, path, response);
      statuses.push(`${path}=${status}`);
      for (const [text] of body.matchAll(/new Error\([^)]*\)/g)) htmlErrors.add(`${path} ${text}`);
      for (const word of ['ECONNREFUSED', 'httpStatus', 'requestId', MARKS.controlRequestId]) if (body.includes(word)) htmlErrors.add(`${path} HAS ${word}`);
    }
    console.log(`\nHTML | ${label} | ${[...htmlErrors].join(' ; ')}`);
    console.log(`\n>>> ${label}: ${statuses.join(' ')}`);
    await report('web', label, 'web1');
  };
  await visit('BFF refused (nothing listening)');
  await listen();
  await visit('all ok (logged in)');
  const kinds = ['anonymous', 'destroy', '500', '401', '429', 'html', 'truncated', 'leading-text', 'empty', 'half-body', 'wrong-shape', 'null', 'redirect', 'bad-location', 'error-object', 'foreign-error', 'bff-403', 'bff-500'];
  for (const kind of kinds) { behave = () => kind; await visit(`every call: ${kind}`); }
  for (const kind of [...kinds.slice(1), 'wrong-row']) { behave = (p) => (p === 'auth.getCurrentUser' ? 'user' : kind); await visit(`user ok, task calls: ${kind}`); }
  behave = () => 'hang';
  await visit('hang + client abort', { abortAfter: 600 });
  behave = (p) => (p === 'auth.getCurrentUser' ? 'user' : 'hang');
  await visit('user ok, task hang + client abort', { abortAfter: 600 });
  behave = () => '500';
  await visit('HEAD, every call: 500', { method: 'HEAD' });
  behave = () => 'user';
  const form = `email=${encodeURIComponent(MARKS.email)}&password=${MARKS.password}`;
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS', 'HEAD', 'PATCH']) {
    const result = await request({ port: 3100, method, path: `/login?${SECRET_QUERY}`, headers: { ...webHeaders, 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(form) }, body: form });
    keep('web', 'other methods', `${method} /login`, result);
    console.log(`>>> ${method} /login ${result.status}`);
  }
  await report('web', 'other methods with a form body', 'web1');
  for (const path of [`/_serverFn/abc?${SECRET_QUERY}`, `/_serverFn/${MARKS.requesterText}`, `/%E0%A4%A?${SECRET_QUERY}`, `/tasks/%?${SECRET_QUERY}`, `/today?${SECRET_QUERY}&x=%E0%A4%A`, `//evil.example/${MARKS.bearer}?${SECRET_QUERY}`, `/assets/none.js?${SECRET_QUERY}`, `/today?a=${'x'.repeat(9000)}&${SECRET_QUERY}`]) {
    const got = await request({ port: 3100, path, headers: webHeaders });
    keep('web', 'odd paths', path, got);
    console.log(`>>> ${path.slice(0, 60)} ${got.status}`);
    const posted = await request({ port: 3100, method: 'POST', path, headers: { ...webHeaders, 'content-type': 'application/json' }, body: `{"password":"${MARKS.password}"` });
    keep('web', 'odd paths', `POST ${path}`, posted);
    console.log(`>>> POST ${path.slice(0, 60)} ${posted.status}`);
  }
  await report('web', 'odd paths', 'web1');
  const head = `Cookie: ${COOKIE}\r\nAuthorization: Bearer ${MARKS.bearer}\r\n`;
  const handshake = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64');
  const raws = {
    'bad host': `GET /login?${SECRET_QUERY} HTTP/1.1\r\nHost: a b%%%<>\r\n${head}\r\n`,
    'bad host port': `GET /today?${SECRET_QUERY} HTTP/1.1\r\nHost: app.example.com:99999999\r\n${head}\r\n`,
    'no host': `GET /login?${SECRET_QUERY} HTTP/1.0\r\n${head}\r\n`,
    'absolute form': `GET http://[bad/login?${SECRET_QUERY} HTTP/1.1\r\nHost: x\r\n${head}\r\n`,
    'bad header': `GET /login?${SECRET_QUERY} HTTP/1.1\r\nHost: x\r\nBad Header ${MARKS.bearer}\r\n${head}\r\n`,
    'huge header': `GET /login HTTP/1.1\r\nHost: x\r\nCookie: a=${'y'.repeat(70000)}${MARKS.accessCookie}\r\n\r\n`,
    'truncated body': `POST /login HTTP/1.1\r\nHost: x\r\n${head}Content-Length: 5000\r\n\r\npassword=${MARKS.password}`,
    'bad chunked': `POST /login HTTP/1.1\r\nHost: x\r\n${head}Transfer-Encoding: chunked\r\n\r\nZZZ\r\n${MARKS.password}\r\n`,
    upgrade: `GET /login?${SECRET_QUERY} HTTP/1.1\r\nHost: x\r\n${head}Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: ${handshake}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
    connect: `CONNECT example.com:443 HTTP/1.1\r\nHost: example.com\r\n${head}\r\n`,
    'bad forwarded proto': `GET /login?${SECRET_QUERY} HTTP/1.1\r\nHost: x\r\nX-Forwarded-Proto: ::\r\nX-Forwarded-Host: %%%\r\n${head}\r\n`,
  };
  for (const [label, text] of Object.entries(raws)) { const line = await raw(3100, text); if (line.includes(' 500')) expected500 += 1; console.log(`>>> raw ${label}: ${line}`); await report('web', `raw ${label}`, 'web1'); }
  sh('docker', 'stop', 'web1');
  await report('web', 'shutdown', 'web1');
  sh('docker', 'run', '-d', '--name', 'web2', '--network', 'host', '-e', 'PORT=3101', '-e', `BFF_INTERNAL_URL=http://user:${MARKS.dbPassword}@bad host`, '-e', 'BFF_PUBLIC_URL=https://api.example.com', `web-${VARIANT}`);
  await waitFor(3101, '/robots.txt');
  keep('web', 'invalid internal BFF URL', '/today', await request({ port: 3101, path: `/today?${SECRET_QUERY}`, headers: webHeaders }));
  await report('web', 'invalid internal BFF URL', 'web2');
  await close();
}

const PG = 'pg-t239';
const REDIS = 'redis-t239';
const DB_URL = `postgres://app:${MARKS.dbPassword}@127.0.0.1:55432/tooday`;
const REDIS_URL = `redis://default:${MARKS.redisPassword}@127.0.0.1:56379`;
const JWT = mark('JWT').padEnd(48, 'x');
const EMAILSECRET = mark('EMAILHASH').padEnd(48, 'y');
const bffEnv = (over = {}) => Object.entries({ NODE_ENV: 'production', BFF_PORT: '3200', BFF_LOG_FORMAT: 'json', BFF_ALLOWED_ORIGINS: 'https://app.example.com', BFF_TRUSTED_PROXY_HOPS: '1', DATABASE_URL: DB_URL, REDIS_URL, BFF_JWT_SECRET: JWT, BFF_EMAIL_HASH_SECRET: EMAILSECRET, ...over }).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
const psql = (sql) => spawnSync('docker', ['exec', PG, 'psql', '-U', 'app', '-d', 'tooday', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' });

async function measureBff() {
  const secrets = { jwt: mark('JWT'), emailHash: mark('EMAILHASH') };
  sh('docker', 'run', '-d', '--name', PG, '-p', '55432:5432', '-e', 'POSTGRES_USER=app', '-e', `POSTGRES_PASSWORD=${MARKS.dbPassword}`, '-e', 'POSTGRES_DB=tooday', process.env.PG_IMAGE);
  sh('docker', 'run', '-d', '--name', REDIS, '-p', '56379:6379', process.env.REDIS_IMAGE, 'redis-server', '--requirepass', MARKS.redisPassword);
  for (let i = 0; i < 60; i += 1) { if (psql('select 1').status === 0) break; await sleep(500); }
  await sleep(2000);
  spawnSync('docker', ['run', '--name', 'migrate1', '--network', 'host', ...bffEnv(), 'bff', 'bun', 'src/migrate.ts']);
  await report('bff', 'migrate', 'migrate1', secrets);
  sh('docker', 'run', '-d', '--name', 'bff1', '--network', 'host', ...bffEnv({ BFF_PG_CONNECT_TIMEOUT_MS: '1000' }), 'bff');
  await waitFor(3200, '/health');
  await report('bff', 'start', 'bff1', secrets);
  startWeb('web3', 3102, 'http://127.0.0.1:3200');
  await waitFor(3102, '/robots.txt');
  await logsSince('web3');

  let session = {};
  const tokenMarks = () => ({ ...secrets, ...(session.accessToken ? { liveAccessToken: session.accessToken, liveRefreshToken: session.refreshToken } : {}), ...(session.old ? { oldRefreshToken: session.old } : {}) });
  let ip = 1;
  const call = async (procedure, input, { get = false, headers = {}, body, noAuth = false } = {}) => {
    ip += 1;
    const auth = !noAuth && session.accessToken ? { authorization: `Bearer ${session.accessToken}` } : {};
    const base = { host: 'api.example.com', 'x-client': 'native', 'x-forwarded-for': `198.51.100.${ip % 250}`, ...auth, ...headers };
    const result = get
      ? await request({ port: 3200, path: `/trpc/${procedure}?input=${encodeURIComponent(JSON.stringify(input))}&${SECRET_QUERY}`, headers: base })
      : await request({ port: 3200, method: 'POST', path: `/trpc/${procedure}?${SECRET_QUERY}`, headers: { 'content-type': 'application/json', ...base }, body: body ?? JSON.stringify(input) });
    console.log(`>>> ${procedure} ${result.status}`);
    return result;
  };
  const take = (result) => { const data = JSON.parse(result.body)?.result?.data; const pair = data?.tokens ?? data; if (pair?.accessToken) session = { ...session, accessToken: pair.accessToken, refreshToken: pair.refreshToken }; };
  const account = { email: MARKS.email, password: MARKS.password, name: 'Mark' };
  const browser = () => ({ cookie: `__Host-tooday_at=${session.accessToken}; __Host-tooday_rt=${session.refreshToken}` });
  const everything = async () => {
    await call('auth.signup', { ...account, email: `x${ip}${MARKS.email}` }, { noAuth: true });
    await call('auth.login', account, { noAuth: true });
    await call('auth.getCurrentUser', null, { get: true });
    await call('auth.refresh', { refreshToken: session.refreshToken ?? MARKS.refreshCookie }, { noAuth: true });
    await call('auth.refresh', {}, { noAuth: true, headers: { cookie: `__Host-tooday_rt=${MARKS.refreshCookie}`, origin: 'https://app.example.com' } });
    await call('task.snapshot', { kind: 'range', from: '2026-12-21', to: '2026-12-27' }, { get: true });
    await call('task.create', { title: MARKS.title, projectId: null, date: '2026-12-22', startAt: '09:00', durationMin: 30 });
    await call('auth.changePassword', { currentPassword: MARKS.password, newPassword: MARKS.password2 });
    await call('auth.deleteAccount', { password: MARKS.password });
    await call('auth.logout', { refreshToken: MARKS.refreshCookie });
    await request({ port: 3200, path: '/sync/events', headers: { authorization: `Bearer ${session.accessToken}`, host: 'api.example.com' }, abortAfter: 700 });
    for (const path of ['/today', '/projects', `/tasks/${TASK.id}`, '/insights', '/login']) await request({ port: 3102, path: `${path}?${SECRET_QUERY}`, headers: { ...webHeaders, ...browser() } });
  };

  take(await call('auth.signup', account, { noAuth: true }));
  await call('auth.signup', account, { noAuth: true });
  take(await call('auth.login', account, { noAuth: true }));
  await call('auth.login', { ...account, password: `${MARKS.password}-wrong` }, { noAuth: true });
  await call('auth.getCurrentUser', null, { get: true });
  session.old = session.refreshToken;
  take(await call('auth.refresh', { refreshToken: session.refreshToken }, { noAuth: true }));
  take(await call('auth.changePassword', { currentPassword: MARKS.password, newPassword: MARKS.password2 }));
  account.password = MARKS.password2;
  await call('auth.changePassword', { currentPassword: MARKS.password, newPassword: MARKS.password2 });
  await report('bff', 'normal auth flow', 'bff1', tokenMarks());

  await call('auth.login', null, { noAuth: true, body: `{"email":"${MARKS.email}","password":"${MARKS.password}"` });
  await call('auth.login', null, { noAuth: true, body: `${MARKS.password}` });
  await call('auth.login', { email: { v: MARKS.email }, password: [MARKS.password] }, { noAuth: true });
  await call('auth.login', { email: `${MARKS.email}\u0000`, password: `${MARKS.password}\u0000` }, { noAuth: true });
  await call('auth.signup', { ...account, email: `nul${MARKS.email}`, name: 'a\u0000b' }, { noAuth: true });
  await call('auth.signup', { ...account, email: `lone${MARKS.email}`, name: 'a\ud800b' }, { noAuth: true });
  await call('auth.login', account, { noAuth: true, headers: { 'content-type': 'text/plain' } });
  await call('auth.login', { ...account, password: 'z'.repeat(2_000_000) }, { noAuth: true });
  await call('auth.refresh', { refreshToken: `${MARKS.refreshCookie}\u0000` }, { noAuth: true });
  await call('auth.refresh', {}, { noAuth: true, headers: { ...browser(), origin: `https://user:${MARKS.password}@evil.example/${MARKS.bearer}` } });
  await call('auth.refresh', {}, { noAuth: true, headers: { ...browser(), referer: `https://evil.example/?${SECRET_QUERY}` } });
  await call('auth.getCurrentUser', null, { get: true, noAuth: true, headers: { authorization: `Bearer ${MARKS.bearer}`, 'x-request-id': `${MARKS.bearer} bad` } });
  await call('auth.getCurrentUser', null, { get: true, noAuth: true, headers: { cookie: COOKIE } });
  await call('task.create', { title: `${MARKS.title}\u0000`, projectId: MARKS.requesterText, date: '2026-12-22', startAt: '09:00', durationMin: 30 });
  await call('task.update', { id: MARKS.requesterText, patch: { title: `${MARKS.title}\u0000` } });
  await call('task.snapshot', { kind: 'task', id: `${MARKS.requesterText}\u0000` }, { get: true });
  await call('nope.nope', { password: MARKS.password });
  await request({ port: 3200, path: `/none?${SECRET_QUERY}`, headers: { cookie: COOKIE } });
  await request({ port: 3200, path: `/%E0%A4%A?${SECRET_QUERY}`, headers: { cookie: COOKIE } });
  for (const text of [`GET /ready?${SECRET_QUERY} HTTP/1.1\r\nHost: a b%%\r\nCookie: ${COOKIE}\r\n\r\n`, `POST /trpc/auth.login HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 900\r\n\r\n{"password":"${MARKS.password}"`, `GET /x HTTP/1.1\r\nHost: x\r\nCookie: ${'y'.repeat(70000)}${MARKS.accessCookie}\r\n\r\n`]) await raw(3200, text);
  await report('bff', 'malformed input', 'bff1', tokenMarks());
  await report('web', 'real BFF, normal', 'web3', tokenMarks());

  await everything();
  await report('bff', 'everything, healthy', 'bff1', tokenMarks());
  take(await call('auth.signup', { ...account, email: `second${MARKS.email}` }, { noAuth: true }));
  const second = { ...session };

  console.log(psql('alter table users add constraint t239_check check (length(email) < 3) not valid').stderr);
  await call('auth.signup', { ...account, email: `check${MARKS.email}` }, { noAuth: true });
  console.log(psql('alter table users drop constraint t239_check').stderr);
  console.log(psql('alter table users alter column email type varchar(5) using left(email, 5)').stderr);
  await call('auth.signup', { ...account, email: `long${MARKS.email}` }, { noAuth: true });
  console.log(psql('alter table users alter column email type text').stderr);
  console.log(psql('alter table users alter column password_hash type bytea using null').stderr);
  await call('auth.signup', { ...account, email: `bytea${MARKS.email}` }, { noAuth: true });
  console.log(psql('alter table users rename column email to email_x').stderr);
  session = second;
  await everything();
  console.log(psql('alter table users rename to users_x').stderr);
  await everything();
  await report('bff', 'broken schema', 'bff1', tokenMarks());
  await report('web', 'real BFF, broken schema', 'web3', tokenMarks());

  sh('docker', 'stop', '-t', '1', PG);
  await everything();
  await report('bff', 'database down', 'bff1', tokenMarks());
  await report('web', 'real BFF, database down', 'web3', tokenMarks());
  sh('docker', 'stop', '-t', '1', REDIS);
  await everything();
  await sleep(6000);
  await report('bff', 'database and redis down', 'bff1', tokenMarks());
  await report('web', 'real BFF, database and redis down', 'web3', tokenMarks());
  sh('docker', 'stop', 'bff1');
  await report('bff', 'shutdown', 'bff1', tokenMarks());
  sh('docker', 'start', PG);
  sh('docker', 'start', REDIS);
  await sleep(4000);

  const starts = {
    'db password with a slash': { DATABASE_URL: `postgres://app:${MARKS.dbPassword}/x@127.0.0.1:55432/tooday` },
    'db password with #': { DATABASE_URL: `postgres://app:${MARKS.dbPassword}#x@127.0.0.1:55432/tooday` },
    'db password with ?': { DATABASE_URL: `postgres://app:${MARKS.dbPassword}?x@127.0.0.1:55432/tooday` },
    'db password with %': { DATABASE_URL: `postgres://app:${MARKS.dbPassword}%zz@127.0.0.1:55432/tooday` },
    'db password with @': { DATABASE_URL: `postgres://app:${MARKS.dbPassword}@x@127.0.0.1:55432/tooday` },
    'db bad port': { DATABASE_URL: `postgres://app:${MARKS.dbPassword}@127.0.0.1:abc/tooday` },
    'db wrong password': { DATABASE_URL: `postgres://app:${MARKS.dbPassword}wrong@127.0.0.1:55432/tooday` },
    'db missing sslrootcert': { DATABASE_URL: `${DB_URL}?sslmode=verify-full&sslrootcert=/none/${MARKS.configText}` },
    'db unknown host': { DATABASE_URL: `postgres://app:${MARKS.dbPassword}@nohost.invalid:5432/tooday` },
    'redis wrong password': { REDIS_URL: `redis://default:${MARKS.redisPassword}wrong@127.0.0.1:56379` },
    'redis password with a slash': { REDIS_URL: `redis://default:${MARKS.redisPassword}/x@127.0.0.1:56379` },
    'redis password with %': { REDIS_URL: `redis://default:${MARKS.redisPassword}%zz@127.0.0.1:56379` },
    'redis bad port': { REDIS_URL: `redis://default:${MARKS.redisPassword}@127.0.0.1:abc` },
    'redis bad scheme': { REDIS_URL: `${MARKS.redisPassword}` },
    'jwt secret with newline': { BFF_JWT_SECRET: `${JWT}\n` },
    'jwt secret short': { BFF_JWT_SECRET: mark('JWT') },
    'bad port': { BFF_PORT: MARKS.configText },
  };
  let n = 0;
  for (const [label, over] of Object.entries(starts)) {
    for (const command of [[], ['bun', 'src/migrate.ts']]) {
      n += 1;
      const name = `start${n}`;
      sh('docker', 'run', '-d', '--name', name, '--network', 'host', ...bffEnv({ BFF_PORT: String(3300 + n), BFF_PG_CONNECT_TIMEOUT_MS: '1000', ...over }), 'bff', ...command);
      await sleep(3500);
      const port = 3300 + n;
      if (command.length === 0) await request({ port, method: 'POST', path: '/trpc/auth.login', headers: { 'content-type': 'application/json' }, body: JSON.stringify(account) });
      await report('bff', `start: ${label}${command.length ? ' (migrate)' : ''}`, name, secrets);
      spawnSync('docker', ['rm', '-f', name]);
    }
  }
}

async function measureRealPath() {
  sh('docker', 'run', '-d', '--name', PG, '-p', '55432:5432', '-e', 'POSTGRES_USER=app', '-e', `POSTGRES_PASSWORD=${MARKS.dbPassword}`, '-e', 'POSTGRES_DB=tooday', process.env.PG_IMAGE);
  sh('docker', 'run', '-d', '--name', REDIS, '-p', '56379:6379', process.env.REDIS_IMAGE, 'redis-server', '--requirepass', MARKS.redisPassword);
  for (let i = 0; i < 60; i += 1) { if (psql('select 1').status === 0) break; await sleep(500); }
  await sleep(2000);
  spawnSync('docker', ['run', '--name', 'migrate1', '--network', 'host', ...bffEnv(), 'bff', 'bun', 'src/migrate.ts']);
  sh('docker', 'run', '-d', '--name', 'bff1', '--network', 'host', ...bffEnv({ BFF_PG_CONNECT_TIMEOUT_MS: '1000' }), 'bff');
  await waitFor(3200, '/health');
  startWeb('web3', 3102, 'http://127.0.0.1:3200');
  await waitFor(3102, '/robots.txt');
  const signup = await request({ port: 3200, method: 'POST', path: '/trpc/auth.signup', headers: { 'content-type': 'application/json', 'x-client': 'native', 'x-forwarded-for': '198.51.100.1' }, body: JSON.stringify({ email: MARKS.email, password: MARKS.password, name: LINE_MARKS.userName }) });
  const { accessToken, refreshToken, user } = JSON.parse(signup.body).result.data;
  if (user?.id) LINE_MARKS.liveUserId = user.id;
  Object.assign(LINE_MARKS, { liveAccessToken: accessToken, liveRefreshToken: refreshToken });
  const marks = { liveAccessToken: accessToken, liveRefreshToken: refreshToken, taskIdInUrl: 'MARKTASKID', projectIdInUrl: 'MARKPROJECTID', inputUrl: 'input=%7B', setCookieName: 'set-cookie', requestCookieName: '__Host-tooday' };
  const visit = async (label) => {
    const statuses = [];
    for (const path of ['/', '/login', '/today', '/projects', '/projects/MARKPROJECTID', '/tasks/MARKTASKID', `/tasks/MARKTASKID${'x'.repeat(60)}`, `/projects/MARKPROJECTID${'x'.repeat(60)}`, '/tasks/c0a8012e-0000-4000-8000-000000000001', '/projects/c0a8012e-0000-4000-8000-000000000001', '/tasks/new', '/insights', '/settings']) {
      const response = await request({ port: 3102, path: `${path}?${SECRET_QUERY}`, headers: { ...webHeaders, cookie: `__Host-tooday_at=${accessToken}; __Host-tooday_rt=${refreshToken}` } });
      keep('real', label, path, response);
      statuses.push(`${path}=${response.status}`);
    }
    console.log(`\n>>> ${label}: ${statuses.join(' ')}`);
    await report('web', label, 'web3', marks);
    await report('bff', label, 'bff1', marks);
  };
  await visit('healthy');
  console.log(psql('alter table tasks rename to tasks_x').stderr);
  await visit('tasks table missing');
  console.log(psql('alter table tasks_x rename to tasks').stderr);
  sh('docker', 'stop', '-t', '1', PG);
  await visit('database down');
  sh('docker', 'stop', '-t', '1', 'bff1');
  await visit('BFF down');
  const bffLog = Object.values(containerLog('bff1')).join('\n');
  const withId = newLines.filter(({ requestId }) => requestId !== undefined);
  const missing = withId.filter(({ requestId }) => !bffLog.includes(`"requestId":"${requestId}"`));
  console.log(`REQUEST IDS | web lines ${newLines.length}, with requestId ${withId.length}, not in the BFF log ${missing.length}`);
  if (missing.length > 0) failures.push('request ids missing from the BFF log');
}

const part = process.argv[2];
const parts = { web: measureWeb, bff: measureBff, real: measureRealPath };
if (!parts[part]) throw new Error('usage: measure.mjs web|bff|real');
await parts[part]();
console.log('\n===== SUMMARY =====');
const ALLOWED = new Set(['requesterText', 'configText', 'taskIdInUrl', 'projectIdInUrl']);
const isSecret = (key) => !key.startsWith('control') && !ALLOWED.has(key);
for (const row of summary) console.log(`${row.found.some(isSecret) ? 'STOP' : 'clean'} | ${row.area} | ${row.label} | lines ${row.lines} | ${row.found.join(',')}`);
const stops = summary.filter((row) => row.found.some(isSecret)).length;
console.log(`STOP COUNT ${stops} / ${summary.length}`);
console.log('\n===== NEW LINES =====');
const shapes = new Map();
for (const { routeId, failedRouteId, field_message, httpStatus, requestId, causes } of newLines) {
  const shape = JSON.stringify({ routeId, failedRouteId, field_message, httpStatus, requestId: requestId === undefined ? undefined : 'set', causes });
  shapes.set(shape, (shapes.get(shape) ?? 0) + 1);
}
for (const [shape, count] of shapes) console.log(`${count} | ${shape}`);
if (newLines.length > 0) console.log(`SAMPLE STACK ${JSON.stringify(newLines[0].stack)}`);
for (const failure of failures) console.log(`FAIL | ${failure}`);
console.log(`NEW LINE COUNT ${newLines.length}, FAILURES ${failures.length}`);
writeFileSync(`${process.env.RUNNER_TEMP}/pages-${part}-${VARIANT}.json`, JSON.stringify(pages));
process.exit(stops === 0 && failures.length === 0 ? 0 : 1);
