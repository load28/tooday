import { execFileSync, spawn, spawnSync } from 'node:child_process';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const sh = (...args: string[]) => execFileSync(args[0] as string, args.slice(1), { encoding: 'utf8' });
const secret = () => crypto.randomUUID() + crypto.randomUUID();
const MARK = 'markpathid';
const TASK_ID = '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b';
const PROJECT_ID = 'b1d0f7a2-3c4e-4f5a-8b6c-7d8e9f0a1b2c';
const UNKNOWN = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const password = `pw-${crypto.randomUUID()}`;

type Side = { name: string; bff: number; web: number; db: string; redis: number; token: string };
const sides: Side[] = [
  { name: 'before', bff: 3200, web: 3100, db: 'before', redis: 1, token: '' },
  { name: 'after', bff: 3201, web: 3101, db: 'after', redis: 2, token: '' },
];

const pages = (id: string) => [`/tasks/${id}`, `/projects/${id}`];
const MALFORMED = [MARK, 'abc', TASK_ID.replaceAll('-', '') + MARK, `${TASK_ID}${MARK}`, `${TASK_ID}%0A`, `%7B${TASK_ID}%7D`, 'a'.repeat(70), '%00'];

async function until(label: string, check: () => Promise<boolean>) {
  for (let i = 0; i < 120; i += 1) {
    if (await check().catch(() => false)) return;
    await sleep(500);
  }
  throw new Error(`${label} not ready`);
}

async function start(side: Side) {
  sh('docker', 'exec', process.env.PG_ID as string, 'createdb', '-U', 'postgres', side.db);
  const env = {
    DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:5432/${side.db}`,
    REDIS_URL: `redis://127.0.0.1:6379/${side.redis}`,
    BFF_PORT: String(side.bff),
    BFF_LOG_FORMAT: 'json',
    BFF_ALLOWED_ORIGINS: 'https://app.example.com',
    BFF_TRUSTED_PROXY_HOPS: '1',
    BFF_JWT_SECRET: secret(),
    BFF_EMAIL_HASH_SECRET: secret(),
  };
  const flags = Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
  console.log(sh('docker', 'run', '--rm', '--network', 'host', ...flags, `bff-${side.name}`, 'bun', 'src/migrate.ts').slice(0, 300));
  sh('docker', 'run', '-d', '--name', `bff-${side.name}`, '--network', 'host', ...flags, `bff-${side.name}`);
  await until('bff', async () => (await fetch(`http://127.0.0.1:${side.bff}/ready`)).status === 200);
  const web = ['-e', `PORT=${side.web}`, '-e', `BFF_PUBLIC_URL=http://localhost:${side.bff}`, '-e', `BFF_INTERNAL_URL=http://127.0.0.1:${side.bff}`];
  sh('docker', 'run', '-d', '--name', `web-${side.name}`, '--network', 'host', ...web, `web-${side.name}`);
  await until('web', async () => (await fetch(`http://127.0.0.1:${side.web}/robots.txt`)).status === 200);
}

async function call(side: Side, procedure: string, input: unknown, get = false) {
  const base = `http://127.0.0.1:${side.bff}/trpc/${procedure}`;
  const headers = { 'content-type': 'application/json', 'x-client': 'native', 'x-forwarded-for': '198.51.100.7', ...(side.token ? { authorization: `Bearer ${side.token}` } : {}) };
  const response = get
    ? await fetch(`${base}?input=${encodeURIComponent(JSON.stringify(input))}`, { headers })
    : await fetch(base, { method: 'POST', headers, body: JSON.stringify(input) });
  return { status: response.status, body: await response.text() };
}

async function open(side: Side, path: string, signedIn = true) {
  const headers = { 'accept-language': 'ko', 'x-forwarded-for': '198.51.100.7', ...(signedIn ? { cookie: `__Host-tooday_at=${side.token}` } : {}) };
  const response = await fetch(`http://127.0.0.1:${side.web}${path}`, { headers, redirect: 'manual' });
  return { status: response.status, location: response.headers.get('location'), body: await response.text(), headers: Object.fromEntries(response.headers) };
}

const logs = (name: string) => {
  const { stdout, stderr } = spawnSync('docker', ['logs', name], { encoding: 'utf8', maxBuffer: 1 << 28 });
  return stdout + stderr;
};

const visible = (html: string) => html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '<script/>');
const normal = (html: string) =>
  html
    .replace(/nonce="[^"]*"/g, 'nonce=""')
    .replace(/content="[A-Za-z0-9+/]{22}=="/g, 'content="nonce"')
    .replace(/[A-Za-z0-9+/]{22}==/g, 'NONCE')
    .replace(/\/assets\/[^"'\\\s)]+/g, '/assets/X')
    .replace(/localhost:320[01]/g, 'localhost:BFF')
    .replace(/\b1[789]\d{11}\b/g, 'TIME');

function firstDifference(a: string, b: string) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  return i === a.length && i === b.length ? null : `@${i} ${JSON.stringify(a.slice(Math.max(0, i - 80), i + 160))} <> ${JSON.stringify(b.slice(Math.max(0, i - 80), i + 160))}`;
}
const scripts = (html: string) => [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(([, text]) => text ?? '').join('\n---\n');

for (const side of sides) await start(side);
const userIds: Record<string, string> = {};
for (const side of sides) {
  const signed = JSON.parse((await call(side, 'auth.signup', { email: 'one@example.com', password, name: '하나' })).body);
  side.token = signed.result.data.accessToken;
  userIds[side.name] = signed.result.data.user.id;
  console.log(side.name, 'project', (await call(side, 'task.createProject', { id: PROJECT_ID, name: '앱', color: 'blue' })).status);
  console.log(side.name, 'task', (await call(side, 'task.create', { id: TASK_ID, title: '회의', projectId: PROJECT_ID, date: '2026-12-22', startAt: '09:00', durationMin: 30 })).status);
}
const clean = (side: Side, html: string) => normal(html).replaceAll(userIds[side.name] as string, 'USER');

console.log('\n## statuses (signed in)');
const seen: Record<string, Record<string, Awaited<ReturnType<typeof open>>>> = {};
for (const id of [...MALFORMED, TASK_ID.toUpperCase(), PROJECT_ID.toUpperCase(), PROJECT_ID.replaceAll('-', ''), UNKNOWN, TASK_ID, PROJECT_ID]) {
  for (const path of pages(id)) {
    const row: Record<string, Awaited<ReturnType<typeof open>>> = {};
    for (const side of sides) row[side.name] = await open(side, path);
    seen[path] = row;
    console.log(`${path.slice(0, 70)} | ${row.before?.status} | ${row.after?.status} | echoed ${row.before?.body.includes(MARK)}/${row.after?.body.includes(MARK)}`);
  }
}
console.log('\n## statuses (signed out)');
for (const id of [MARK, UNKNOWN]) for (const path of pages(id)) for (const side of sides) {
  const { status, location } = await open(side, path, false);
  console.log(`${path} | ${side.name} | ${status} ${location}`);
}

console.log('\n## other screens');
for (const path of ['/today', '/projects', '/settings', '/nope']) {
  const a = await open(sides[0] as Side, path);
  const b = await open(sides[1] as Side, path);
  console.log(path, a.status, b.status);
}

console.log('\n## same page before and after');
for (const path of [`/tasks/${TASK_ID}`, `/projects/${PROJECT_ID}`, ...pages(UNKNOWN), `/tasks/${TASK_ID.toUpperCase()}`]) {
  const { before, after } = seen[path] as { before: { body: string; headers: object }; after: { body: string; headers: object } };
  console.log(path, 'length', before.body.length, 'diff', firstDifference(clean(sides[0] as Side, before.body), clean(sides[1] as Side, after.body)));
}

console.log('\n## malformed 404 = unknown 404 (after)');
for (const [index, kind] of (['tasks', 'projects'] as const).entries()) {
  const side = sides[1] as Side;
  const malformedPath = pages(MARK)[index] as string;
  const unknownPath = pages(UNKNOWN)[index] as string;
  const malformed = clean(side, seen[malformedPath]?.after?.body ?? '').replaceAll(MARK, 'ID');
  const unknown = clean(side, seen[unknownPath]?.after?.body ?? '').replaceAll(UNKNOWN, 'ID');
  console.log(kind, 'visible diff', firstDifference(visible(malformed), visible(unknown)));
  console.log(kind, 'malformed visible', visible(malformed).slice(-900));
  console.log(kind, 'malformed state', scripts(malformed).slice(-1500));
  console.log(kind, 'unknown state', scripts(unknown).slice(-1500));
  const headersOf = (path: string) => JSON.stringify(Object.keys(seen[path]?.after?.headers ?? {}).sort());
  console.log(kind, 'headers equal', headersOf(malformedPath) === headersOf(unknownPath), headersOf(malformedPath));
}

console.log('\n## API');
const id = MARK;
const task = { title: '회의', projectId: null, date: '2026-12-22', startAt: '09:00', durationMin: 30 };
const calls: [string, string, unknown, boolean][] = [
  ['snapshot task', 'task.snapshot', { kind: 'task', id }, true],
  ['snapshot project', 'task.snapshot', { kind: 'project', projectId: id }, true],
  ['byId', 'task.byId', { id }, true],
  ['project', 'task.project', { projectId: id }, true],
  ['create id', 'task.create', { ...task, id }, false],
  ['create projectId', 'task.create', { ...task, projectId: id }, false],
  ['createProject id', 'task.createProject', { id, name: 'p', color: 'blue' }, false],
  ['update id', 'task.update', { id, patch: { status: 'done' } }, false],
  ['update projectId', 'task.update', { id: TASK_ID, patch: { projectId: id } }, false],
  ['delete', 'task.delete', { id }, false],
];
for (const [label, procedure, input, get] of calls) {
  const a = await call(sides[0] as Side, procedure, input, get);
  const b = await call(sides[1] as Side, procedure, input, get);
  console.log(`${label} | ${a.status} | ${b.status} | echoed ${a.body.includes(MARK)}/${b.body.includes(MARK)} | ${b.body.slice(0, 160)}`);
}

console.log('\n## logs');
for (const side of sides) {
  const bff = logs(`bff-${side.name}`);
  const web = logs(`web-${side.name}`);
  const count = (text: string, word: string) => text.split('\n').filter((line) => line.includes(word)).length;
  console.log(`${side.name} | trpc_internal_error ${count(bff, 'trpc_internal_error')} | ssr_route_failed ${count(web, 'ssr_route_failed')} | mark lines bff ${count(bff, MARK)} web ${count(web, MARK)} | lines bff ${bff.split('\n').length} web ${web.split('\n').length}`);
  console.log(bff.split('\n').filter((line) => line.includes('"error"')).slice(0, 2).map((line) => line.slice(0, 260)).join('\n'));
  console.log(web.split('\n').slice(0, 6).map((line) => line.slice(0, 260)).join('\n'));
}

console.log('\n## browser (after)');
const chrome = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-web-security', '--remote-debugging-port=9222', '--user-data-dir=/tmp/t245-chrome', 'about:blank'], { stdio: 'ignore' });
await until('chrome', async () => (await fetch('http://127.0.0.1:9222/json/version')).ok);
async function visit(side: Side, path: string) {
  const target = (await (await fetch('http://127.0.0.1:9222/json/new?about:blank', { method: 'PUT' })).json()) as { webSocketDebuggerUrl: string };
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener('open', resolve));
  let next = 0;
  const waiting = new Map<number, (value: any) => void>();
  const problems: string[] = [];
  const requests: string[] = [];
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(String(data));
    if (message.id) waiting.get(message.id)?.(message.result ?? message.error);
    if (message.method === 'Runtime.exceptionThrown') problems.push(`exception ${message.params.exceptionDetails.exception?.description?.slice(0, 200)}`);
    if (message.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(message.params.type)) problems.push(`${message.params.type} ${JSON.stringify(message.params.args.map((arg: any) => arg.value ?? arg.description)).slice(0, 250)}`);
    if (message.method === 'Log.entryAdded') problems.push(`log ${message.params.entry.level} ${message.params.entry.text.slice(0, 200)}`);
    if (message.method === 'Network.requestWillBeSent' && message.params.request.url.includes(`:${side.bff}/`)) requests.push(decodeURIComponent(message.params.request.url).slice(21, 140));
  });
  const send = (method: string, params: object = {}): Promise<any> => new Promise((resolve) => {
    next += 1;
    waiting.set(next, resolve);
    socket.send(JSON.stringify({ id: next, method, params }));
  });
  for (const domain of ['Runtime', 'Log', 'Network', 'Page']) await send(`${domain}.enable`);
  await send('Network.setCookie', { name: '__Host-tooday_at', value: side.token, url: 'https://localhost/', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' });
  await send('Page.navigate', { url: `http://localhost:${side.web}${path}` });
  await sleep(5000);
  const { result } = await send('Runtime.evaluate', { expression: 'JSON.stringify({ path: location.pathname, text: document.body.innerText.slice(0, 200), hydrated: Object.keys(document.body.firstElementChild ?? {}).concat(Object.keys(document)).some((key) => key.startsWith("__react")) })' });
  console.log(`${side.name} ${path}\n   ${result?.value}\n   problems ${JSON.stringify(problems)}\n   bff ${JSON.stringify(requests)}`);
  socket.close();
}
for (const side of sides) for (const path of [...pages(MARK), ...pages(UNKNOWN), `/tasks/${TASK_ID}`, `/projects/${PROJECT_ID}`]) await visit(side, path);
chrome.kill();
