import { SQL } from 'bun';

const label = process.argv[2] ?? '';
const withRedis = process.argv[3] === 'redis';
const BFF = `${import.meta.dir}/../apps/bff`;
const PG = process.env.PG_URL ?? '';
const dbName = `rev_${label}_${withRedis ? 'r' : 'm'}`;
const admin = new SQL(PG);
const dbUrl = new URL(PG);
dbUrl.pathname = `/${dbName}`;
const out: string[] = [];
const note = (name: string, value: unknown) => out.push(`${name}: ${JSON.stringify(value)}`);
const PASSWORD = ['rev', 'iew', 'pass', '123456'].join('-');

await admin.unsafe(`drop database if exists ${dbName} with (force)`);
await admin.unsafe(`create database ${dbName}`);
if (withRedis) {
  const r = new Bun.RedisClient(process.env.REDIS_URL_BASE ?? '');
  await r.send('FLUSHALL', []);
  r.close();
}

async function start(port: number) {
  const logs: Record<string, unknown>[] = [];
  const env: Record<string, string> = {
    NODE_ENV: 'development',
    BFF_LOG_FORMAT: 'json',
    BFF_PORT: String(port),
    DATABASE_URL: dbUrl.href,
    BFF_SHUTDOWN_DRAIN_DELAY_MS: '1500',
    BFF_TRUSTED_PROXY_HOPS: '1',
  };
  if (withRedis) env.REDIS_URL = process.env.REDIS_URL_BASE ?? '';
  const child = Bun.spawn([process.execPath, '--no-env-file', 'src/index.ts'], { cwd: BFF, env, stdout: 'pipe', stderr: 'pipe' });
  const read = async (stream: ReadableStream<Uint8Array>) => {
    let buffer = '';
    const decoder = new TextDecoder();
    for await (const chunk of stream) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines.filter(Boolean)) {
        try {
          logs.push(JSON.parse(line));
        } catch {
          logs.push({ message: `(JSON 아님) ${line}` });
        }
      }
    }
  };
  const reading = Promise.all([read(child.stdout), read(child.stderr)]);
  const until = Date.now() + 30_000;
  while (!logs.some((l) => l.message === 'server_started')) {
    if (Date.now() > until || child.exitCode !== null) throw new Error(`기동 실패 ${JSON.stringify(logs)}`);
    await Bun.sleep(50);
  }
  return { base: `http://127.0.0.1:${port}`, child, logs, reading };
}
type Pod = Awaited<ReturnType<typeof start>>;

const call = (pod: Pod, path: string, input: unknown, token?: string) =>
  fetch(`${pod.base}/trpc/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:3000',
      'X-Client': 'native',
      'X-Forwarded-For': '9.9.9.9',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: input === undefined ? undefined : JSON.stringify(input),
  });

async function signup(pod: Pod, email: string): Promise<string> {
  const res = await call(pod, 'auth.signup', { email, password: PASSWORD, name: 'rev' });
  const body = (await res.json()) as { result?: { data?: { accessToken?: string } } };
  const token = body.result?.data?.accessToken;
  if (!token) throw new Error(`가입 실패 ${res.status} ${JSON.stringify(body)}`);
  return token;
}

async function openSse(pod: Pod, token: string) {
  const startedAt = Date.now();
  const res = await fetch(`${pod.base}/sync/events`, { headers: { Authorization: `Bearer ${token}` } });
  const state = { status: res.status, text: '', closedAfter: null as number | null };
  void (async () => {
    const decoder = new TextDecoder();
    try {
      if (res.body) for await (const chunk of res.body) state.text += decoder.decode(chunk, { stream: true });
    } catch {}
    state.closedAfter = Date.now() - startedAt;
  })();
  await Bun.sleep(250);
  return state;
}
const kind = (s: Awaited<ReturnType<typeof openSse>>) =>
  `${s.status} ${s.text.includes('event: change') ? '자리 받음' : s.text.replace(/\d+/g, 'N').trim()} ${s.closedAfter === null ? '열림' : '닫힘'}`;

async function ready(pod: Pod) {
  const res = await fetch(`${pod.base}/ready`).catch((e: Error) => e);
  if (res instanceof Error) return '연결 안 됨';
  return { status: res.status, cache: res.headers.get('cache-control'), body: await res.json() };
}

const a = await start(4101);
const b = await start(4102);
note('/ready', await ready(a));
note('/health', (await fetch(`${a.base}/health`)).status);

const capToken = await signup(a, 'cap@example.com');
const cap = [];
for (let i = 0; i < 6; i++) cap.push(await openSse(a, capToken));
note('한 Pod에 여섯', cap.map(kind));
note('다른 Pod에 하나 더', kind(await openSse(b, capToken)));

const revokeToken = await signup(a, 'revoke@example.com');
const here = await openSse(a, revokeToken);
const there = await openSse(b, revokeToken);
note('폐기 전', [kind(here), kind(there)]);
note('logoutAll', (await call(a, 'auth.logoutAll', undefined, revokeToken)).status);
await Bun.sleep(1_000);
note('폐기 1초 뒤 [같은 Pod, 다른 Pod]', [kind(here), kind(there)]);
note('폐기된 토큰', (await fetch(`${a.base}/sync/events`, { headers: { Authorization: `Bearer ${revokeToken}` } })).status);

const changeToken = await signup(a, 'change@example.com');
const here2 = await openSse(a, changeToken);
const there2 = await openSse(b, changeToken);
note('비밀번호 변경', (await call(a, 'auth.changePassword', { currentPassword: PASSWORD, newPassword: `${PASSWORD}-next` }, changeToken)).status);
await Bun.sleep(1_000);
note('변경 1초 뒤 [같은 Pod, 다른 Pod]', [kind(here2), kind(there2)]);

await admin.unsafe(`alter database ${dbName} allow_connections false`);
await admin.unsafe(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${dbName}'`);
await Bun.sleep(300);
note('DB를 막은 뒤 /ready', await ready(a));
note('DB를 막은 뒤 /health', (await fetch(`${a.base}/health`)).status);
await admin.unsafe(`alter database ${dbName} allow_connections true`);
await Bun.sleep(500);
note('DB를 연 뒤 /ready', await ready(a));

note('종료 전 열린 SSE', cap.filter((s) => s.closedAfter === null).length);
a.child.kill('SIGTERM');
await Bun.sleep(500);
note('drain 중 /ready', await ready(a));
note('drain 중 열린 SSE', cap.filter((s) => s.closedAfter === null).length);
const code = await Promise.race([a.child.exited, Bun.sleep(15_000).then(() => '15초 안에 안 끝남')]);
await Bun.sleep(200);
note('종료 코드', code);
note('종료 뒤 열린 SSE', cap.filter((s) => s.closedAfter === null).length);
note('shutdown_completed', a.logs.filter((l) => l.message === 'shutdown_completed').map(({ time, timestamp, ts, ...rest }) => rest));
b.child.kill('SIGTERM');
await Promise.race([b.child.exited, Bun.sleep(15_000)]);
const counts = new Map<string, number>();
for (const l of [...a.logs, ...b.logs]) {
  const key = [l.level, l.message, l.rule, l.scope, l.backend, l.path, l.status].filter((x) => x !== undefined).join(' ');
  counts.set(key, (counts.get(key) ?? 0) + 1);
}
for (const key of [...counts.keys()].sort()) note(`로그 ${key}`, counts.get(key));
await Bun.write(`/tmp/rev/${label}_${withRedis ? 'redis' : 'memory'}.txt`, `${out.join('\n')}\n`);
console.log(`=== ${label} ${withRedis ? 'Redis 있음' : 'Redis 없음'}\n${out.join('\n')}`);
process.exit(0);
