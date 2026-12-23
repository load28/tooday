import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const [label = '', pid = ''] = process.argv.slice(2);
const api = 'http://localhost:3002/trpc';
const redis = execSync('docker ps -q --filter publish=6379').toString().trim();
const pg = execSync('docker ps -q --filter publish=5432').toString().trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const head = { 'content-type': 'application/json', origin: 'http://localhost:3000' };
const USERS = 500, EACH = 4;
const cookies: string[] = [];
const jar = (res: Response) => res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
for (let i = 0; i < USERS; i += 20) cookies.push(...(await Promise.all(Array.from({ length: 20 }, async (_, j) => jar(await fetch(`${api}/auth.signup`, { method: 'POST', headers: head, body: JSON.stringify({ email: `l${Date.now()}x${i + j}@tooday.app`, name: '하나', password: `correct-horse-${Date.now()}`, signupKey: crypto.randomUUID() }) }))))));
const rss = () => Math.round(Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1]) / 1024);
const active = () => execSync(`docker exec ${pg} psql -U postgres -d tooday_test -Atc "select count(*) filter (where state='active'), count(*), (select sum(calls) from (select 0 calls) x) from pg_stat_activity where application_name <> 'psql' and datname='tooday_test'"`).toString().trim();
for (const [mode, stop] of [['돌아옴', 2500], ['계속 멈춤', 90_000]] as const) {
  await sleep(8000);
  execSync(`docker exec ${redis} redis-cli config resetstat`); Bun.gc(true);
  const before = rss(); let peak = before; let waiting = 0; let most = 0; const dbs: string[] = [];
  const timer = setInterval(() => { peak = Math.max(peak, rss()); most = Math.max(most, waiting); }, 50);
  execSync(`docker pause ${redis}`); const back = setTimeout(() => { try { execSync(`docker unpause ${redis}`); } catch {} }, stop);
  const from = performance.now(); const tally = new Map<string, number>(); const times: number[] = [];
  const call = async (path: string, init: RequestInit) => { waiting++; try { const r = await fetch(`${api}/${path}`, init); await r.text(); tally.set(`${path.split('?')[0]} ${r.status}`, (tally.get(`${path.split('?')[0]} ${r.status}`) ?? 0) + 1); return r; } finally { waiting--; } };
  const db = sleep(700).then(() => dbs.push(active()));
  await Promise.all(cookies.map(async (cookie, i) => {
    let mine = cookie; let refresh: Promise<boolean> | null = null;
    await Promise.all(Array.from({ length: EACH }, async () => {
      const get = () => call('task.projects', { headers: { ...head, cookie: mine } });
      const res = await get();
      if (res.status === 401) { refresh ??= call('auth.refresh', { method: 'POST', headers: { ...head, cookie: mine }, body: JSON.stringify({ refreshKey: (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", "") }) }).then((r) => { if (r.ok) { mine = jar(r); cookies[i] = mine; } return r.ok; }); if (await refresh) await get(); }
      times.push(performance.now() - from);
    }));
  }));
  await db; const took = Math.round(performance.now() - from);
  if (stop > 10_000) { clearTimeout(back); execSync(`docker unpause ${redis}`); }
  await sleep(1500); clearInterval(timer);
  const stats = execSync(`docker exec ${redis} redis-cli info commandstats`).toString().split('\n').map((l) => /cmdstat_(\w+):calls=(\d+)/.exec(l)).filter(Boolean).map((m) => `${m![1]} ${m![2]}`).join(', ');
  console.log(`[${label}] ${USERS}명×${EACH} ${mode}: ${took}ms, ${[...tally].map(([k, v]) => `${k}: ${v}`).join(', ')} | 함께 기다린 요청 최대 ${most}, RSS ${before} → ${peak}MB, DB 연결(활성|전체|_) 0.7초에 ${dbs} | Redis ${stats}`);
}
process.exit(0);
