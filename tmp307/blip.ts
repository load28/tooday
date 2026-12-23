import { execSync } from 'node:child_process';
import net from 'node:net';

const label = process.argv[2];
const api = 'http://localhost:3002/trpc';
const id = execSync('docker ps -aq --filter publish=6379').toString().trim();
const sh = (c: string) => execSync(c);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const password = 'tooday-pass-123';

const pairs = new Set<[net.Socket, net.Socket]>();
let refuse = false;
let dropReplies = false;
const cutAll = () => { for (const [a, b] of pairs) { a.destroy(); b.destroy(); } pairs.clear(); };
let server: net.Server;
const listen = () => new Promise<void>((done) => {
  server = net.createServer((client) => {
    const up = net.connect(6379, '127.0.0.1');
    const pair: [net.Socket, net.Socket] = [client, up];
    pairs.add(pair);
    const drop = dropReplies;
    client.on('data', (d) => up.write(d));
    up.on('data', (d) => { if (!dropReplies && !drop) client.write(d); });
    for (const s of pair) { s.on('error', () => {}); s.on('close', () => { client.destroy(); up.destroy(); pairs.delete(pair); }); }
  }).listen(6380, '127.0.0.1', done);
});
await listen();
execSync('touch /tmp/proxy-ready');

const outages: Record<string, { begin: () => void; end: () => Promise<void> }> = {
  멈춤: { begin: () => { sh(`docker pause ${id}`); }, end: async () => { sh(`docker unpause ${id}`); } },
  끊김: { begin: () => { refuse = true; server.close(); cutAll(); }, end: async () => { refuse = false; await listen(); } },
  답잃음: { begin: () => { dropReplies = true; }, end: async () => { dropReplies = false; cutAll(); } },
};

while (!(await fetch('http://localhost:3002/ready').catch(() => null))?.ok) await sleep(300);

let n = 0;
type User = { email: string; accessToken: string; refreshToken: string };
async function call(p: string, input: object | null, token?: string) {
  const t = performance.now();
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-Client': 'native' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${api}/${p}`, input ? { method: 'POST', headers, body: JSON.stringify(input) } : { headers }).catch((e) => e as Error);
  const body = res instanceof Error ? null : await res.json();
  return { status: res instanceof Error ? res.name : res.status, ms: Math.round(performance.now() - t), body };
}
async function user(): Promise<User> {
  const email = `m${Date.now()}x${n++}@tooday.app`;
  const r = await call('auth.signup', { email, name: 'n', password, signupKey: crypto.randomUUID() });
  if (!r.body?.result) throw new Error(JSON.stringify(r));
  return { email, ...r.body.result.data };
}
const refresh = (u: User, token?: string) => call('auth.refresh', { refreshToken: u.refreshToken, refreshKey: 'k'.repeat(43) }, token);
const ops: [string, (u: User) => ReturnType<typeof call>][] = [
  ['로그아웃+토큰', (u) => call('auth.logout', { refreshToken: u.refreshToken }, u.accessToken)],
  ['로그아웃', (u) => call('auth.logout', { refreshToken: u.refreshToken })],
  ['로그인+토큰', (u) => call('auth.login', { email: u.email, password }, u.accessToken)],
  ['로그인', (u) => call('auth.login', { email: u.email, password })],
  ['갱신+토큰', (u) => refresh(u, u.accessToken)],
  ['갱신', (u) => refresh(u)],
  ['공개+토큰', (u) => call('pub.appConfig', null, u.accessToken)],
  ['사용자확인', (u) => call('auth.getCurrentUser', null, u.accessToken)],
];
const alive = async (token: string) => { const { status } = await call('auth.getCurrentUser', null, token); return status === 200 ? '살아있음' : status === 401 ? '끝남' : `?${status}`; };

const plan: [string, number][] = [
  ['멈춤', 0], ['멈춤', 500], ['멈춤', 1500], ['멈춤', 2500], ['멈춤', 3000], ['멈춤', 3800], ['멈춤', 4500],
  ['끊김', 100], ['끊김', 500], ['끊김', 1500], ['끊김', 3000], ['끊김', 3800], ['끊김', 4500], ['끊김', 9000],
  ['답잃음', 500], ['답잃음', 1500], ['답잃음', 3000],
];
for (const [kind, stop] of plan) {
  const got = new Map<string, string[]>();
  const note = (name: string, value: string) => got.set(name, [...(got.get(name) ?? []), value]);
  for (let k = 0; k < 3; k += 1) {
    const users = await Promise.all(ops.map(() => user()));
    const racers = await Promise.all([1, 2, 3, 4].map(() => user()));
    const outage = outages[kind]!;
    if (stop) outage.begin();
    const over = sleep(stop).then(() => (stop ? outage.end() : undefined));
    const sent = ops.map(async ([name, run], i) => ({ name, u: users[i] as User, r: await run(users[i] as User) }));
    const raced = racers.map(async (u) => { const [out, next] = await Promise.all([call('auth.logout', { refreshToken: u.refreshToken }, u.accessToken), refresh(u)]); return { u, out, next }; });
    const [answers, races] = [await Promise.all(sent), await Promise.all(raced)];
    await over;
    for (let t = 0; t < 40 && (await alive((users[7] as User).accessToken)) !== '살아있음'; t += 1) await sleep(250);
    for (const { name, u, r } of answers) note(name, `${r.status}@${r.ms}${name.startsWith('로그아웃') ? `/${await alive(u.accessToken)}` : ''}`);
    for (const { u, out, next } of races) {
      const token = next.body?.result?.data?.accessToken ?? u.accessToken;
      const again = await call('auth.refresh', { refreshToken: next.body?.result?.data?.refreshToken ?? u.refreshToken });
      note('로그아웃과 갱신 함께', `${out.status}/${next.status}/${await alive(token)}/뒤갱신${again.status}`);
    }
  }
  console.log(`## [${label}] ${kind} ${stop}ms | ${[...got].map(([k, v]) => k === '로그아웃과 갱신 함께' ? `${k} ${JSON.stringify(Object.fromEntries([...new Set(v)].map((x) => [x, v.filter((y) => y === x).length])))}` : `${k} ${v.join(' ')}`).join(' | ')}`);
}
process.exit(0);
