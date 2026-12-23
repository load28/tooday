import { execSync } from 'node:child_process';
const api = 'http://localhost:3002/trpc', web = 'http://localhost:3000';
const box = (p: number) => execSync(`docker ps -aq --filter publish=${p}`).toString().trim();
const boxes = { Redis: box(6379), DB: box(5432) };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const password = crypto.randomUUID(); let n = 0;
type Jar = Record<string, string>;
const cookies = (r: Response) => Object.fromEntries(r.headers.getSetCookie().map((c) => { const [kv = ''] = c.split(';'); const i = kv.indexOf('='); return [kv.slice(0, i), kv.slice(i + 1)]; })) as Jar;
const call = (p: string, input: object, jar: Jar, signal?: AbortSignal) => fetch(`${api}/${p}`, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', Origin: web, Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') }, body: JSON.stringify(input) });
const who = async (jar: Jar) => (await fetch(`${api}/auth.getCurrentUser`, { headers: { Origin: web, Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') } })).status;
const key = () => crypto.randomUUID() + crypto.randomUUID();
for (const what of ['Redis', 'DB'] as const) for (const cut of [true, false]) for (const again of [false, true]) {
  const seen: Record<string, number> = {};
  await Promise.all([0]);
  for (const at of [200, 700, 1100, 1600, 2100]) {
    const jar = cookies(await call('auth.signup', { email: `m${Date.now()}x${n++}@tooday.app`, name: 'n', password, signupKey: crypto.randomUUID() }, {}));
    const K = key(); const stop = new AbortController();
    execSync(`docker pause ${boxes[what]}`); const back = sleep(2500).then(() => execSync(`docker unpause ${boxes[what]}`));
    const first = call('auth.refresh', { refreshKey: K }, jar, stop.signal).then((r) => `${r.status}${r.headers.getSetCookie().some((c) => /Max-Age=0/i.test(c)) ? ' 쿠키 지움' : ''}`, () => '끊김');
    await sleep(at); if (cut) stop.abort();
    const second = await call('auth.refresh', { refreshKey: K }, jar); let now = { ...jar, ...cookies(second) }; let third = '';
    if (again && second.ok) { const r = await call('auth.refresh', { refreshKey: key() }, now); third = ` 셋째 ${r.status}`; if (r.ok) now = { ...now, ...cookies(r) }; }
    await back; const one = await first; await sleep(cut ? 2500 : 300);
    const line = `첫째 ${one}, 둘째 ${second.status}${third}, 끝의 세션 ${await who(now)}`; seen[line] = (seen[line] ?? 0) + 1;
  }
  console.log(`## [overlap] ${what} 2.5초 멈춤, 첫 요청 ${cut ? '끊음' : '안 끊음'}, 새 토큰 ${again ? '바로 또 씀' : '안 씀'}: ${JSON.stringify(seen)}`);
}
process.exit(0);
