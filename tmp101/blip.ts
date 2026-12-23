import { execSync } from 'node:child_process';
const label = process.argv[2];
const api = 'http://localhost:3002/trpc';
const id = execSync('docker ps -aq --filter publish=6379').toString().trim();
const sh = (c: string) => execSync(c);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let n = 0;
type User = { email: string; accessToken: string; refreshToken: string };
const password = 'correct-horse-101';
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
const ops: [string, (u: User) => ReturnType<typeof call>][] = [
  ['로그아웃+토큰', (u) => call('auth.logout', { refreshToken: u.refreshToken }, u.accessToken)],
  ['로그아웃', (u) => call('auth.logout', { refreshToken: u.refreshToken })],
  ['로그인+토큰', (u) => call('auth.login', { email: u.email, password }, u.accessToken)],
  ['로그인', (u) => call('auth.login', { email: u.email, password })],
  ['갱신', (u) => call('auth.refresh', { refreshToken: u.refreshToken, refreshKey: crypto.randomUUID() })],
  ['사용자 확인', (u) => call('auth.getCurrentUser', null, u.accessToken)],
];
for (const stop of [0, 500, 1500, 2500, 3000, 3800, 4500, 9000]) {
  const got = new Map<string, string[]>();
  for (let k = 0; k < 2; k += 1) {
    const users = await Promise.all(ops.map(() => user()));
    if (stop) sh(`docker pause ${id}`);
    const timer = sleep(stop).then(() => stop && sh(`docker unpause ${id}`));
    await Promise.all(ops.map(async ([name, run], i) => {
      const u = users[i] as User;
      const r = await run(u);
      let after = '';
      if (name.startsWith('로그아웃')) { await timer; await sleep(1500); after = (await call('auth.getCurrentUser', null, u.accessToken)).status === 401 ? '/끝남' : '/살아있음'; }
      got.set(name, [...(got.get(name) ?? []), `${r.status}@${r.ms}${after}`]);
    }));
    await timer; await sleep(stop ? 2500 : 0);
  }
  console.log(`## [${label}] ${stop}ms | ${[...got].map(([k, v]) => `${k} ${v.join(' ')}`).join(' | ')}`);
}
