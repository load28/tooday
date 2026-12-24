import net from 'node:net';
import { RedisClient } from 'bun';
import pg from 'pg';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { newId } from '#bff/platform/ids';

const N = Number(process.env.N ?? 3000);
const LABEL = process.env.LABEL ?? '';
const secret = 'x'.repeat(48);
const DB = process.env.PG_TEST_URL!;
const REDIS = process.env.REDIS_TEST_URL!;
const env = { ...process.env, NODE_ENV: 'development', DATABASE_URL: DB, REDIS_URL: REDIS, BFF_JWT_SECRET: secret, BFF_MIGRATE_ON_BOOT: 'true', BFF_SHUTDOWN_DRAIN_DELAY_MS: '1000', BFF_LOG_FORMAT: 'json', BFF_RATE_LIMIT_TRPC_USER: '100000000', BFF_SHUTDOWN_SSE_SPREAD_MS: process.env.SPREAD ?? '0' };
const start = async (port: number, cpu: string) => {
  const p = Bun.spawn(['taskset', '-c', cpu, 'bun', 'src/index.ts'], { env: { ...env, BFF_PORT: String(port) }, stdout: Bun.file(`/tmp/bff${port}.log`), stderr: Bun.file(`/tmp/bff${port}.err`) });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/ready`)).ok) return p; } catch {} await Bun.sleep(100); }
  throw new Error('not ready ' + (await Bun.file(`/tmp/bff${port}.err`).text()).slice(0, 2000));
};
const a = await start(3101, '1');
const b = await start(3102, '0');
const db = new pg.Client(DB); await db.connect();
await db.query('truncate users cascade');
const ids = Array.from({ length: N + 1 }, () => newId());
await db.query(`insert into users(id,email,name,password_hash) select u, u||'@x.test', 'n', 'x' from unnest($1::uuid[]) u`, [ids]);
await db.query(`insert into sync_counters(user_id,seq) select u, 40 from unnest($1::uuid[]) u`, [ids]);
await db.query(`insert into tasks(id,user_id,title,date,start_at,duration_min,status,position,sync_seq) select gen_random_uuid(), u, '업무 '||g, to_char(date '2026-12-20' + g%14,'YYYY-MM-DD'), '09:00', 30, 'todo', lpad(g::text,6,'0'), g from unnest($1::uuid[]) u, generate_series(1,40) g`, [ids]);
await db.query('analyze'); await db.end();
const redis = new RedisClient(REDIS);
const store = new RedisRefreshTokenStore({ redis, idleTtlMs: 9e8, absoluteTtlMs: 9e8, reuseGraceMs: 1e4 } as never);
const jwt = createAccessTokenService({ secret, previousSecret: null, ttlMs: 9e5 });
const tokens: string[] = [];
for (let i = 0; i < ids.length; i += 200) tokens.push(...(await Promise.all(ids.slice(i, i + 200).map(async (id) => { const s = await store.issue(id); return jwt.sign({ userId: id, sessionId: s.sessionId }); }))));
redis.close();
const pct = (xs: number[], p: number) => { const s = [...xs].sort((x, y) => x - y); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))]! * 10) / 10 : -1; };
const read = async (token: string, path: string, input: unknown) => {
  const t = performance.now();
  try { const r = await fetch(`http://127.0.0.1:3102/trpc/${path}?input=${encodeURIComponent(JSON.stringify(input))}`, { headers: { authorization: `Bearer ${token}` } }); await r.text(); return { ms: performance.now() - t, ok: r.ok }; } catch { return { ms: performance.now() - t, ok: false }; }
};
let signals = 0; const KILL_AFTER = Number(process.env.KILL_AFTER ?? 0); const SPREAD = Number(process.env.SPREAD ?? 0);
let open = 0, herd = false; const back: number[] = []; const pulls: number[] = []; const failed: string[] = []; let firstClose = 0;
const arrivals: number[] = [];
const sse = (i: number, port: number, onFirst: () => void) => {
  let retry = 3000, seen = false, buf = '';
  const s = net.connect(port, '127.0.0.1', () => s.write(`GET /sync/events HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${tokens[i]}\r\n\r\n`));
  s.on('data', (d) => { if (seen) { if (port === 3101 && herd && d.toString().includes('event: change')) signals++; return; } buf += d.toString(); const m = /retry: (\d+)/.exec(buf); if (m) retry = Number(m[1]); if (buf.includes('event: change') && m) { seen = true; onFirst(); } });
  s.on('error', () => {});
  s.on('close', () => {
    if (port !== 3101) return;
    open--; firstClose ||= performance.now();
    const closed = performance.now();
    setTimeout(() => { arrivals.push(performance.now() - firstClose); sse(i, 3102, async () => {
      back.push(performance.now() - closed - retry);
      const r = await read(tokens[i]!, 'task.changes', { cursor: 38, limit: 1000 });
      if (r.ok) pulls.push(r.ms); else failed.push('pull');
    }); }, retry);
  });
};
const t0 = performance.now();
for (let i = 0; i < N; i += 100) { await Promise.all(Array.from({ length: Math.min(100, N - i) }, (_, k) => new Promise<void>((r) => sse(i + k, 3101, () => { open++; r(); })))); }
console.log(`## ${LABEL} N=${N} 연결 ${open} (${Math.round(performance.now() - t0)}ms)`);
const base: number[] = []; const during: number[] = []; let bad = 0; let stop = false;
const prober = (async () => { while (!stop) { void read(tokens[N]!, 'task.snapshot', { kind: 'range', from: '2026-12-20', to: '2026-12-27' }).then((r) => { if (!r.ok) bad++; (herd ? during : base).push(r.ms); }); await Bun.sleep(25); } })();
await Bun.sleep(4000); herd = true;
const cpu0 = (await Bun.file(`/proc/${b.pid}/stat`).text()).split(' ');
const killed = performance.now(); a.kill('SIGTERM');
setTimeout(() => a.kill('SIGTERM'), 3000); setTimeout(() => a.kill('SIGINT'), 3500);
let aDone = 0; void a.exited.then(() => { aDone = performance.now() - killed; });
if (KILL_AFTER) setTimeout(() => { console.log(`## ${LABEL} SIGKILL 때 열린 연결 ${open}`); a.kill('SIGKILL'); }, KILL_AFTER);
if (SPREAD > 3000 && !KILL_AFTER) setTimeout(async () => {
  const at = performance.now(); const openNow = open;
  const r = await fetch('http://127.0.0.1:3102/trpc/task.createProject', { method: 'POST', headers: { authorization: `Bearer ${tokens[N - 1]}`, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'p', color: 'blue' }) });
  for (let i = 0; i < 100 && signals === 0; i++) await Bun.sleep(10);
  console.log(`## ${LABEL} 나눠 닫는 중(옛 Pod에 열린 ${openNow}개) 새 Pod에서 저장 ${r.status}, 옛 Pod의 SSE가 받은 신호 ${signals} (${Math.round(performance.now() - at)}ms)`);
}, 1000 + SPREAD / 2);
const until = performance.now() + 45_000;
while (back.length < N && performance.now() < until) await Bun.sleep(50);
const took = performance.now() - firstClose; await Bun.sleep(500); stop = true; await prober; await Bun.sleep(1500);
const perSec = Array.from({ length: Math.ceil(took / 1000) }, (_, s) => arrivals.filter((t) => t >= s * 1000 && t < (s + 1) * 1000).length);
console.log(`## ${LABEL} 다시 붙은 ${back.length}/${N}, 첫 끊김부터 ${Math.round(took)}ms, 옛 Pod 종료 ${Math.round(aDone)}ms, 초당 도착 ${perSec.join(',')}`);
console.log(`## ${LABEL} 다른 사용자 조회 ms: 평소 p50 ${pct(base, .5)} p95 ${pct(base, .95)} max ${pct(base, 1)} | 몰릴 때 p50 ${pct(during, .5)} p95 ${pct(during, .95)} max ${pct(during, 1)} (${during.length}개, 실패 ${bad})`);
console.log(`## ${LABEL} 재접속이 신호 받기까지 p50 ${pct(back, .5)} p95 ${pct(back, .95)} max ${pct(back, 1)} | 델타 p50 ${pct(pulls, .5)} p95 ${pct(pulls, .95)} max ${pct(pulls, 1)} 실패 ${failed.length}`);
console.log('## A 로그', (await Bun.file('/tmp/bff3101.log').text()).split('\n').filter((l) => /shutdown_|"level":"error"/.test(l)).slice(0, 5).join('\n').slice(0, 900));
console.log('## B 경고', (await Bun.file('/tmp/bff3102.log').text()).split('\n').filter((l) => /"level":"(warn|error)"/.test(l)).slice(0, 5).join('\n').slice(0, 900));
b.kill('SIGKILL'); a.kill('SIGKILL'); process.exit(0);
