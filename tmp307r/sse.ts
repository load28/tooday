import { execSync } from 'node:child_process';
const label = process.argv[2];
const base = 'http://localhost:3002';
const id = execSync('docker ps -aq --filter publish=6379').toString().trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
while (!(await fetch(`${base}/ready`).catch(() => null))?.ok) await sleep(300);
let n = 0;
async function post(p: string, input: object, token?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-Client': 'native' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const t = performance.now();
  const res = await fetch(`${base}/trpc/${p}`, { method: 'POST', headers, body: JSON.stringify(input) });
  return { status: res.status, ms: Math.round(performance.now() - t), body: await res.json() };
}
async function sse(token: string) {
  const t = performance.now();
  const c = new AbortController();
  const res = await fetch(`${base}/sync/events`, { headers: { Authorization: `Bearer ${token}` }, signal: c.signal });
  const ms = Math.round(performance.now() - t);
  c.abort();
  return { status: res.status, ms };
}
for (const stop of [3000, 3800, 4500, 5000, 5500, 6000, 7000, 8000, 9000, 10000]) {
  const got: string[] = [];
  for (let k = 0; k < 2; k += 1) {
    const users = [];
    for (const wait of [100, 1000, 2000]) users.push({ wait, u: (await post('auth.signup', { email: `s${Date.now()}x${n++}@tooday.app`, name: 'n', password: 'tooday-pass-123', signupKey: crypto.randomUUID() })).body.result.data });
    execSync(`docker pause ${id}`);
    const over = sleep(stop).then(() => execSync(`docker unpause ${id}`));
    const runs = users.map(async ({ wait, u }) => {
      await sleep(wait);
      const first = await sse(u.accessToken);
      if (first.status === 200) return `+${wait}:SSE200@${first.ms}`;
      const r = await post('auth.refresh', { refreshToken: u.refreshToken, refreshKey: 'r'.repeat(43) }, u.accessToken);
      return `+${wait}:SSE${first.status}@${first.ms}>갱신${r.status}@${r.ms}`;
    });
    got.push(...(await Promise.all(runs)));
    await over;
    await sleep(2500);
  }
  console.log(`## [${label}] 멈춤 ${stop} | ${got.join(' | ')}`);
}
process.exit(0);
