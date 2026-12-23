import { randomUUID } from 'node:crypto';

const [mode, oldDir] = process.argv.slice(2);
const db = process.env.LIVE_DB as string;
const children: ReturnType<typeof Bun.spawn>[] = [];

async function bff(dir: string, port: number, redisUrl: string) {
  const env = { ...process.env, DATABASE_URL: db, REDIS_URL: redisUrl, BFF_PORT: String(port), BFF_TRUSTED_PROXY_HOPS: '1', BFF_MIGRATE_ON_BOOT: 'false', BFF_LOG_FORMAT: 'json' };
  children.push(Bun.spawn(['bun', 'src/index.ts'], { cwd: `${dir}/apps/bff`, env, stdout: Bun.file(`/tmp/bff-${port}.log`), stderr: Bun.file(`/tmp/bff-${port}.err`) }));
  for (let i = 0; i < 100; i += 1) {
    if (await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok, () => false)) return port;
    await Bun.sleep(200);
  }
  throw new Error(`not up ${port}`);
}

let ip = 1;
type Input = { email: string; password: string; name: string; signupKey?: string };
const body = (input: Input) => JSON.stringify(input);
const headers = () => ({ 'Content-Type': 'application/json', 'X-Client': 'native', 'X-Forwarded-For': `10.0.0.${ip++}` });
async function call(port: number, path: string, input: Input) {
  const started = Date.now();
  const res = await fetch(`http://127.0.0.1:${port}/trpc/${path}`, { method: 'POST', headers: headers(), body: body(input) });
  const json = (await res.json()) as { result?: { data: { user: { id: string } } }; error?: { data?: { appCode?: string } } };
  return { status: res.status, user: json.result?.data.user.id ?? null, code: json.error?.data?.appCode ?? null, ms: Date.now() - started };
}
const person = (name: string): Input => ({ email: `${name}-${randomUUID()}@tooday.app`, password: 'tooday-pass-123', name, signupKey: randomUUID() });
const show = (label: string, value: unknown) => console.log(label, JSON.stringify(value));
async function rows(email: string) {
  const sql = new Bun.SQL(db);
  const users = await sql`select id, signup_key is not null as keyed from users where email = ${email}`;
  const audits = await sql`select event from audit_events where user_id in (select id from users where email = ${email})`;
  await sql.end();
  return { users: users.length, keyed: users[0]?.keyed, audits: audits.map((a: { event: string }) => a.event) };
}

const redis = 'redis://127.0.0.1:6379';
try {
  if (mode === 'mixed') {
    const next = await bff(process.cwd(), 4101, redis);
    const prev = await bff(oldDir as string, 4102, redis);
    const a = person('new-first');
    show('새 BFF에 가입', await call(next, 'auth.signup', a));
    show('옛 BFF에 다시', await call(prev, 'auth.signup', a));
    show('새 BFF에 다시', await call(next, 'auth.signup', a));
    show('옛 BFF에 로그인', await call(prev, 'auth.login', a));
    show('행', await rows(a.email));
    const b = person('old-first');
    show('옛 BFF에 가입', await call(prev, 'auth.signup', b));
    show('새 BFF에 다시', await call(next, 'auth.signup', b));
    show('새 BFF에 로그인', await call(next, 'auth.login', b));
    show('행', await rows(b.email));
    const c = person('race');
    show('두 BFF에 겹쳐서', await Promise.all([next, prev, next].map((p) => call(p, 'auth.signup', c))));
    show('행', await rows(c.email));
    const d = person('cut');
    const socket = await Bun.connect({ hostname: '127.0.0.1', port: next, socket: { data() {} } });
    const payload = body(d);
    const head = Object.entries({ ...headers(), 'Content-Length': String(Buffer.byteLength(payload)) }).map(([k, x]) => `${k}: ${x}`);
    socket.write(`POST /trpc/auth.signup HTTP/1.1\r\nHost: x\r\n${head.join('\r\n')}\r\n\r\n${payload}`);
    socket.flush();
    await Bun.sleep(5);
    socket.end();
    await Bun.sleep(1500);
    show('답을 받기 전에 끊은 뒤 행', await rows(d.email));
    show('다시', await call(next, 'auth.signup', d));
    show('행', await rows(d.email));
  } else {
    const live = new Set<{ end(): void }>();
    let up = true;
    Bun.listen<{ peer?: Awaited<ReturnType<typeof Bun.connect>>; wait: Uint8Array[] }>({
      hostname: '127.0.0.1',
      port: 6400,
      socket: {
        async open(s) {
          s.data = { wait: [] };
          if (!up) return void s.end();
          live.add(s);
          s.data.peer = await Bun.connect({ hostname: '127.0.0.1', port: 6379, socket: { data: (_, chunk) => void s.write(chunk), close: () => void s.end() } });
          for (const chunk of s.data.wait) s.data.peer.write(chunk);
        },
        data(s, chunk) {
          if (s.data.peer) s.data.peer.write(chunk);
          else s.data.wait.push(new Uint8Array(chunk));
        },
        close(s) {
          live.delete(s);
          s.data?.peer?.end();
        },
      },
    });
    const port = await bff(oldDir ?? process.cwd(), 4103, 'redis://127.0.0.1:6400');
    show('평소 가입', await call(port, 'auth.signup', person('normal')));
    const e = person('outage');
    up = false;
    for (const s of live) s.end();
    show('Redis가 끊긴 동안 가입', await call(port, 'auth.signup', e));
    show('끊긴 동안 다시', await call(port, 'auth.signup', e));
    show('행', await rows(e.email));
    up = true;
    await Bun.sleep(12_000);
    const again = await call(port, 'auth.signup', e);
    show('돌아온 뒤 다시', again);
    show('비밀번호가 다르면', await call(port, 'auth.signup', { ...e, password: 'another-password' }));
    show('키가 다르면', await call(port, 'auth.signup', { ...e, signupKey: randomUUID() }));
    show('행', await rows(e.email));
    const log = await Bun.file('/tmp/bff-4103.log').text();
    show('보안 로그', log.split('\n').filter((l) => l.includes('"security"')).map((l) => (JSON.parse(l) as { message?: string; msg?: string }).message ?? l.slice(0, 120)));
    show('로그에 키', log.includes(e.signupKey as string));
  }
} finally {
  for (const child of children) child.kill();
}
process.exit(0);
