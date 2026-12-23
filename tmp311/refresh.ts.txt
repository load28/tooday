import { execSync } from 'node:child_process';
const label = process.argv[2];
const api = 'http://localhost:3002/trpc';
const id = execSync('docker ps -aq --filter publish=6379').toString().trim();
const pg = execSync('docker ps -aq --filter publish=5432').toString().trim();
const sh = (c: string) => execSync(c);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const password = crypto.randomUUID();
async function call(p: string, input: object | null, token?: string) {
  const t = performance.now();
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-Client': 'native' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${api}/${p}`, input ? { method: 'POST', headers, body: JSON.stringify(input) } : { headers }).catch((e) => e as Error);
  const body = res instanceof Error ? null : await res.json();
  return { status: res instanceof Error ? res.name : res.status, ms: Math.round(performance.now() - t), body };
}
async function user() {
  const r = await call('auth.signup', { email: `m${Date.now()}x${n++}@tooday.app`, name: 'n', password, signupKey: crypto.randomUUID() });
  if (!r.body?.result) throw new Error(JSON.stringify(r));
  return r.body.result.data as { accessToken: string; refreshToken: string };
}
const key = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex');
for (const [what, box] of [['Redis', id], ['DB', pg]] as const) for (const stop of what === 'Redis' ? [0, 500, 1500, 2500, 3000, 3800, 4500, 9000] : [500, 1500, 3000]) {
  const got: Record<string, string[]> = { '키 있음': [], '키 없음': [], '다음 갱신(같은 키)': [] };
  for (let k = 0; k < 3; k += 1) {
    const [a, b] = [await user(), await user()];
    if (stop) sh(`docker pause ${box}`);
    const timer = sleep(stop).then(() => stop && sh(`docker unpause ${box}`));
    const refreshKey = key();
    const [x, y] = await Promise.all([call('auth.refresh', { refreshToken: a.refreshToken, refreshKey }), call('auth.refresh', { refreshToken: b.refreshToken })]);
    got['키 있음']!.push(`${x.status}@${x.ms}`); got['키 없음']!.push(`${y.status}@${y.ms}`);
    await timer; await sleep(stop ? 2500 : 0);
    const again = await call('auth.refresh', { refreshToken: a.refreshToken, refreshKey });
    const same = x.body?.result && again.body?.result ? (x.body.result.data.refreshToken === again.body.result.data.refreshToken ? '같은 토큰' : '다른 토큰') : '';
    got['다음 갱신(같은 키)']!.push(`${again.status}${same && `(${same})`}`);
  }
  console.log(`## [${label}] ${what} ${stop}ms | ${Object.entries(got).map(([k, v]) => `${k} ${v.join(' ')}`).join(' | ')}`);
}
