import { it } from 'bun:test';
import { RedisClient } from 'bun';
import { pgAppTestUrl, testDatabase } from '#bff/platform/db/testing';
import { RedisRateLimiter } from '#bff/platform/rate-limit/redis';
import { testRedis } from '#bff/platform/redis/testing';

const W = process.env.WHERE ?? '?';
const PR = W === 'pr';
const say = (l: string) => console.log(`## [${W}] ${l}`);
const cwd = `${import.meta.dir}/..`;
const REDIS = `${process.env.REDIS_TEST_URL}/14`;
const S = '9007199254740991', I64 = '9223372036854775807';
const RULES = ['LOGIN_IP', 'LOGIN_EMAIL_IP', 'LOGIN_EMAIL', 'SIGNUP_IP', 'REFRESH_IP', 'REAUTH_USER', 'TRPC_USER', 'TRPC_ANON'];
const COUNTS = ['BFF_TRUSTED_PROXY_HOPS', 'BFF_SSE_MAX_CONNECTIONS_PER_USER', 'BFF_READS_PER_USER', 'BFF_QUOTA_TASKS_PER_USER', 'BFF_QUOTA_PROJECTS_PER_USER', 'BFF_PASSWORD_HASH_CONCURRENCY', 'BFF_PASSWORD_HASH_QUEUE', 'BFF_PG_POOL_SIZE', 'BFF_EXPECTED_REPLICAS', ...RULES.map((r) => `BFF_RATE_LIMIT_${r}`)];
const TIMES = ['BFF_SSE_MAX_LIFETIME_MS', 'BFF_REFRESH_IDLE_TTL_MS', 'BFF_REFRESH_REUSE_GRACE_MS', 'BFF_SHUTDOWN_TIMEOUT_MS'];
const WINDOWS = RULES.map((r) => `BFF_RATE_LIMIT_${r}_WINDOW_MS`);
const all = (names: string[], v: string) => Object.fromEntries(names.map((n) => [n, v]));

async function boot(env: Record<string, string>) {
  const child = Bun.spawn([process.execPath, '--no-env-file', 'src/index.ts'], { cwd, env: { NODE_ENV: 'test', BFF_LOG_FORMAT: 'json', BFF_PORT: '0', BFF_MIGRATE_ON_BOOT: 'false', DATABASE_URL: pgAppTestUrl, ...env }, stdout: 'pipe', stderr: 'pipe' });
  const raw: string[] = [];
  const read = async (s: ReadableStream<Uint8Array>) => { let b = ''; for await (const c of s.pipeThrough(new TextDecoderStream())) { b += c; const p = b.split('\n'); b = p.pop() ?? ''; raw.push(...p.filter(Boolean)); } if (b) raw.push(b); };
  const done = Promise.all([read(child.stdout), read(child.stderr)]);
  const parsed = () => raw.map((l) => { try { return JSON.parse(l); } catch { return { level: 'raw', message: l }; } });
  for (let i = 0; i < 400 && child.exitCode === null && !raw.some((l) => l.includes('"server_started"')); i++) await Bun.sleep(25);
  const started = parsed().find((l) => l.message === 'server_started');
  if (!started) await done;
  return { child, raw, parsed, base: started ? `http://127.0.0.1:${started.port}` : null };
}
const J = { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' };
const jar = (r: Response) => r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
async function flow(name: string, env: Record<string, string>) {
  await testDatabase();
  if (env.REDIS_URL) { const r = new RedisClient(REDIS); await r.send('FLUSHDB', []); r.close(); }
  const s = await boot(env);
  if (!s.base) { say(`${name}: 기동 안 함 exit ${s.child.exitCode} 줄 ${s.raw.length} ${s.parsed()[0]?.message} | ${s.parsed()[0]?.field_message}`); return; }
  const post = (p: string, b: unknown, cookie = '') => fetch(`${s.base}/trpc/${p}`, { method: 'POST', headers: { ...J, cookie }, body: JSON.stringify(b) });
  const out: string[] = [];
  const up = await post('auth.signup', { email: 'a@b.co', password: 'long enough words', name: 'a' }); let c = jar(up); out.push(`가입 ${up.status}`);
  const old = c;
  const re = await post('auth.refresh', {}, c); out.push(`갱신 ${re.status}`); if (re.ok) c = jar(re);
  out.push(`옛 토큰 ${(await post('auth.refresh', {}, old)).status}`);
  out.push(`로그인 ${(await post('auth.login', { email: 'a@b.co', password: 'long enough words' })).status}`);
  out.push(`프로젝트 ${(await post('task.createProject', { name: 'p', color: 'blue' }, c)).status}`);
  out.push(`업무 ${(await post('task.create', { title: 't', date: '2026-12-24', startAt: '09:00', durationMin: 30 }, c)).status}`);
  out.push(`읽기 ${(await fetch(`${s.base}/trpc/task.range?input=${encodeURIComponent(JSON.stringify({ from: '2026-12-24', to: '2026-12-24' }))}`, { headers: { cookie: c } })).status}`);
  const sse = await fetch(`${s.base}/sync/events`, { headers: { cookie: c } }); const rd = sse.body!.getReader(); const first = new TextDecoder().decode((await rd.read()).value);
  let more = '열림'; void rd.read().then((r) => { if (r.done) more = '닫힘'; }, () => { more = '끊김'; }); await Bun.sleep(400); out.push(`SSE ${sse.status} ${first.includes('change') ? '신호' : first.slice(0, 20)} ${more}`);
  s.child.kill('SIGTERM'); out.push(`종료 ${await Promise.race([s.child.exited, Bun.sleep(4000).then(() => '4초 안에 안 끝남')])}`); s.child.kill('SIGKILL');
  const bad = s.parsed().filter((l) => l.level !== 'info').map((l) => `${l.message}:${String(l.field_message ?? l.rule ?? '').slice(0, 80)}`);
  say(`${name}: ${out.join(' | ')} | 경고 ${[...new Set(bad)].join(' ; ') || '없음'}`);
}

it('개수와 시간', async () => {
  for (const [b, env] of [['DB', {}], ['Redis', { REDIS_URL: REDIS }]] as const) {
    await flow(`기본값 ${b}`, env);
    for (const v of PR ? [S] : [S, I64, '1e21']) {
      await flow(`개수 17개=${v} ${b}`, { ...all(COUNTS, v), ...env });
      await flow(`시간 4개=${v} ${b}`, { ...all(TIMES, v), ...env });
      await flow(`창 8개=${v} ${b}`, { ...all(WINDOWS, v), ...env });
    }
  }
  if (PR) for (const v of [I64, '1e21']) await flow(`BFF_QUOTA_TASKS_PER_USER=${v}`, { BFF_QUOTA_TASKS_PER_USER: v });
}, 170_000);

it('본문', async () => {
  const CAP = 134_217_728;
  await testDatabase();
  const runs: Array<[string | null, number[]]> = [[null, [102_400, 102_401, CAP, CAP + 1]], [String(CAP - 1), [CAP - 1, CAP, CAP + 1]], [String(CAP), [CAP - 1, CAP, CAP + 1]], ...(PR ? [] : [[String(CAP * 2), [CAP, CAP + 1]] as [string, number[]]])];
  for (const [limit, sizes] of runs) {
    const s = await boot(limit ? { BFF_BODY_LIMIT_BYTES: limit } : {});
    if (!s.base) { say(`본문 상한 ${limit}: 기동 안 함 ${s.raw}`); continue; }
    for (const size of sizes) for (const chunked of [false, true]) {
      const head = '{"email":"a@b.co","password":"', tail = '"}'; const f = `/tmp/body${size}`;
      if (!(await Bun.file(f).exists())) await Bun.write(f, head + 'x'.repeat(size - head.length - tail.length) + tail);
      const p = Bun.spawn(['curl', '-sS', '-m', '30', '-i', '-H', 'Expect:', '-H', 'Content-Type: application/json', '-H', 'Origin: http://localhost:3000', ...(chunked ? ['-H', 'Transfer-Encoding: chunked'] : []), '--data-binary', `@${f}`, `${s.base}/trpc/auth.login`], { stdout: 'pipe', stderr: 'pipe' });
      const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
      say(`본문 상한 ${limit ?? '기본값'} 크기 ${size}(128MiB${size - CAP >= 0 ? '+' : ''}${size - CAP}) ${chunked ? 'chunked' : 'length'}: ${o.split('\r\n')[0]} CORS ${/access-control-allow-origin/i.test(o)} 본문 ${o.split('\r\n\r\n').pop()?.slice(0, 90)} ${e.trim().slice(0, 60)}`);
    }
    s.child.kill('SIGKILL');
  }
}, 170_000);

it('진입점', async () => {
  await testDatabase();
  const over: Record<string, string> = { BFF_PORT: '65536', BFF_BODY_LIMIT_BYTES: '134217729', BFF_ACCESS_TTL_MS: '34560000001', BFF_REFRESH_ABSOLUTE_TTL_MS: '34560000999', BFF_PG_MAX_LIFETIME_SECONDS: '2147484', BFF_PG_STATEMENT_TIMEOUT_MS: '2147483649', BFF_PG_QUERY_RESPONSE_TIMEOUT_MS: '2147483649', BFF_IDLE_TIMEOUT_SECONDS: '256', BFF_SESSION_CUTOFF_CACHE_TTL_MS: '30001', BFF_SSE_MAX_LIFETIME_MS: '9007199254740993', BFF_EXPECTED_REPLICAS: '9007199254740993' };
  for (const [k, v] of Object.entries(over)) for (const entry of ['src/index.ts', 'src/revoke-user-sessions.ts', 'src/migrate.ts']) {
    if (!PR && entry !== 'src/index.ts') continue;
    const p = Bun.spawn([process.execPath, '--no-env-file', entry, ...(entry.includes('revoke') ? ['--all-users'] : [])], { cwd, env: { NODE_ENV: 'test', BFF_LOG_FORMAT: 'json', BFF_MIGRATE_ON_BOOT: 'false', DATABASE_URL: entry.includes('migrate') ? process.env.PG_TEST_URL! : pgAppTestUrl, [k]: v }, stdout: 'pipe', stderr: 'pipe', timeout: 2500 });
    const [so, se] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]); await p.exited;
    const lines = `${so}${se}`.split('\n').filter(Boolean); let l: Record<string, string> = {}; try { l = JSON.parse(lines[0] ?? '{}'); } catch { l = { message: `JSON 아님 ${lines[0]}` }; }
    say(`진입점 ${entry} ${k}: exit ${p.exitCode} ${p.signalCode ?? ''} 줄 ${lines.length} ${l.message} | ${l.field_message ?? ''} | 값 노출 ${lines.join('').includes(v)}`);
  }
}, 170_000);

it('창을 되돌려도 남는 키', async () => {
  const redis = await testRedis(); const limiter = new RedisRateLimiter(redis);
  for (const w of [Number(S), 365 * 86_400_000]) {
    await redis.send('FLUSHDB', []);
    for (let i = 0; i < 3; i++) await limiter.hit('k', 2, w);
    const back = await limiter.hit('k', 2, 1000); await Bun.sleep(1100); const later = await limiter.hit('k', 2, 1000);
    say(`창 ${w} 뒤 1초로 되돌림: ${JSON.stringify(back)} / 1.1초 뒤 ${JSON.stringify(later)}`);
  }
}, 20_000);
