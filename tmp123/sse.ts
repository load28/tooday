import { RedisClient, SQL } from 'bun';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
const N = Number(process.env.N ?? 30000), STEP = Number(process.env.STEP ?? 2500), PORT = 4103, LIMIT = process.env.LIMIT ?? '512m', CAP = process.env.CAP;
const secret = 'measure-only-0123456789-0123456789-abcdef';
const DAY = 86_400_000;
const sh = async (...c: string[]) => { const p = Bun.spawn(c, { stdout: 'pipe', stderr: 'pipe' }); const o = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text()); await p.exited; return o.trim(); };
const repo = process.env.REPO!;
const run = await sh('docker', 'run', '-d', '--name', 'bff', '--network', 'host', '-m', LIMIT, '--memory-swap', LIMIT, '-v', `${repo}:/repo:ro`, '-w', '/repo/apps/bff', '-e', `DATABASE_URL=${process.env.PG_TEST_URL}`, '-e', `REDIS_URL=${process.env.REDIS_TEST_URL}`, '-e', `BFF_PORT=${PORT}`, '-e', `BFF_JWT_SECRET=${secret}`, '-e', 'BFF_LOG_FORMAT=json', '-e', 'BFF_RATE_LIMIT_LOGIN_IP=9999999', '-e', 'BFF_ALLOWED_ORIGINS=http://localhost:3000', ...(CAP ? ['-e', `BFF_SSE_MAX_CONNECTIONS=${CAP}`] : []), 'oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643', 'bun', '--no-env-file', 'src/index.ts');
const id = run.split('\n').at(-1)!;
for (let i = 0; i < 200; i += 1) { try { if ((await fetch(`http://localhost:${PORT}/ready`)).ok) break; } catch {} await Bun.sleep(100); }
const sql = new SQL(process.env.PG_TEST_URL!);
await sql`insert into users (id, email, name, password_hash) select gen_random_uuid(), 'm' || i || '@tooday.app', 'm', 'x' from generate_series(1, ${N}::int) i`;
const users = (await sql`select id from users where email like 'm%@tooday.app'`) as { id: string }[];
const redis = new RedisClient(process.env.REDIS_TEST_URL!);
const store = new RedisRefreshTokenStore({ redis, idleTtlMs: DAY, absoluteTtlMs: DAY, reuseGraceMs: 0 });
const tokens = createAccessTokenService({ jwtSecret: secret, jwtSecretPrevious: null, accessTtlMs: 3_600_000 });
const pid = await sh('docker', 'inspect', '-f', '{{.State.Pid}}', 'bff');
const cg = '/sys/fs/cgroup' + (await sh('sudo', 'cat', `/proc/${pid}/cgroup`)).split('::')[1]!.trim();
console.log('cg', cg);
const mem = async () => { try { const s = await Bun.file(`${cg}/memory.stat`).text(); const cur = Number(await Bun.file(`${cg}/memory.current`).text()); const c = await Bun.file(`${cg}/cpu.stat`).text(); return { anon: Number(/^anon (\d+)/m.exec(s)![1]) / 1048576, sock: Number(/^sock (\d+)/m.exec(s)![1]) / 1048576, cur: cur / 1048576, peak: Number(await Bun.file(`${cg}/memory.peak`).text()) / 1048576, cpu: Number(/usage_usec (\d+)/.exec(c)![1]) / 1e6 }; } catch { return null; } };
let open = 0, refused = 0, closed = 0, signals = 0, polls = 0, pollBad = 0; const pollMs: number[] = [];
const POLL = process.env.POLL !== undefined; const waits: number[] = [];
const sockets: unknown[] = [];
async function connect(user: string, again?: string) {
  const token = again ?? (await tokens.sign({ userId: user, sessionId: (await store.issue(user)).sessionId }));
  const refuse = (x: string) => { refused += 1; const w = Number(/retry: (\d{5})/.exec(x)?.[1]); waits.push(w); if (!POLL) return; void (async () => { const t = performance.now(); try { const r = await fetch(`http://localhost:${PORT}/trpc/task.changes?input=${encodeURIComponent(JSON.stringify({ cursor: 0 }))}`, { headers: { authorization: `Bearer ${token}` } }); await r.text(); if (!r.ok) { pollBad += 1; if (pollBad < 3) console.log('poll', r.status); } } catch { pollBad += 1; } polls += 1; pollMs.push(performance.now() - t); })(); setTimeout(() => void connect(user, token), w); };
  await new Promise<void>((done) => {
    const t = setTimeout(done, 10_000);
    const over = () => { clearTimeout(t); done(); };
    Bun.connect({ hostname: '127.0.0.1', port: PORT, socket: {
      open(s) { s.write(`GET /sync/events?connection=${crypto.randomUUID()} HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer ${token}\r\nAccept: text/event-stream\r\n\r\n`); },
      data(s, d) { const x = d.toString(); if (/retry: \d{5}/.test(x)) { if (!(s as any).data) { (s as any).data = 2; refuse(x); s.end(); over(); } } else if (x.includes('event: change')) { signals += 1; if (!(s as any).data) { (s as any).data = 1; open += 1; over(); } } },
      close(s) { if ((s as any).data === 1) { open -= 1; closed += 1; } over(); }, error() { over(); },
    } } as never).then((s) => sockets.push(s), over);
  });
}
let logins = 0; let hashing = process.env.LOGIN !== undefined;
if (hashing) for (let i = 0; i < 8; i += 1) void (async () => { while (hashing) { try { const r = await fetch(`http://localhost:${PORT}/trpc/auth.login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' }, body: JSON.stringify({ email: `${crypto.randomUUID()}@x.app`, password: 'not-the-password-1' }) }); await r.text(); if (r.status === 401) logins += 1; else if (logins < 3) console.log('login', r.status); } catch { await Bun.sleep(200); } } })();
const pct = (a: number[], p: number) => a.sort((x, y) => x - y)[Math.floor(a.length * p)] ?? -1;
const dead = async () => (await sh('docker', 'inspect', '-f', '{{.State.Running}} oom={{.State.OOMKilled}} code={{.State.ExitCode}}', 'bff'));
const line = async (at: string) => {
  const a = await mem(); const w0 = performance.now(); const lat: number[] = []; let bad = 0;
  while (performance.now() - w0 < 5000) { const t = performance.now(); try { const r = await fetch(`http://localhost:${PORT}/ready`, { signal: AbortSignal.timeout(5000) }); if (!r.ok) bad += 1; await r.text(); } catch { bad += 1; } lat.push(performance.now() - t); await Bun.sleep(20); }
  const b = await mem();
  console.log(`M|${process.env.LOGIN ? '로그인 ' + logins + '번째' : '로그인 없음'} ${at} 열림 ${open} 거절 ${refused} 확인 ${polls}(실패 ${pollBad}, p95 ${pct(pollMs.splice(0), 0.95).toFixed(1)}ms) 끊김 ${closed} anon ${b?.anon.toFixed(0)}MB sock ${b?.sock.toFixed(0)}MB current ${b?.cur.toFixed(0)}MB 최고 ${b?.peak.toFixed(0)}MB cpu ${a && b ? ((b.cpu - a.cpu) / 5).toFixed(2) : '-'}코어 /ready p95 ${pct(lat, 0.95).toFixed(1)}ms 실패 ${bad} | ${await dead()}`);
};
await line('처음');
for (let i = 0; i < N; i += STEP) {
  const q = users.slice(i, i + STEP).map((u) => u.id); 
  await Promise.all(Array.from({ length: 100 }, async () => { for (let u = q.pop(); u; u = q.pop()) await connect(u); }));
  await line(`시도 ${i + STEP}`);
  if (!(await dead()).startsWith('true')) break;
}
if (process.env.HOLD && (await dead()).startsWith('true')) { for (let i = 0; i < Number(process.env.HOLD); i += 1) { await Bun.sleep(15_000); await line(`유지 ${(i + 1) * 20}초`); } }
console.log(`M|기다림 ${waits.length}개 최소 ${Math.min(...waits.slice(0, 50000))} 최대 ${Math.max(...waits.slice(0, 50000))}`, (await sh('bash', '-c', 'docker logs bff 2>&1 | grep -c sse_capacity_reached')));
console.log((await sh('docker', 'logs', '--tail', '3', 'bff')).slice(0, 600));
process.exit(0);
