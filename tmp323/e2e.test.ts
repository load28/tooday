import { it } from 'bun:test';
import { sql } from 'kysely';
import { testDatabase, pgAppTestUrl } from '#bff/platform/db/testing';
import { testRedis } from '#bff/platform/redis/testing';
const say = (l: string) => console.log(`## ${l}`);
const OLD = process.env.OLD === '1';
const S = String(Number.MAX_SAFE_INTEGER), T = '2147483647', C = '34560000000';
const RULES = ['LOGIN_IP', 'LOGIN_EMAIL_IP', 'LOGIN_EMAIL', 'SIGNUP_IP', 'REFRESH_IP', 'REAUTH_USER', 'TRPC_USER', 'TRPC_ANON'];
const MAX: Record<string, string> = {
  BFF_TRUSTED_PROXY_HOPS: S, BFF_REFRESH_REUSE_GRACE_MS: S, BFF_SHUTDOWN_TIMEOUT_MS: S, BFF_ACCESS_TTL_MS: C, BFF_REFRESH_IDLE_TTL_MS: S, BFF_REFRESH_ABSOLUTE_TTL_MS: C,
  BFF_SESSION_CUTOFF_CACHE_TTL_MS: '30000', BFF_SSE_MAX_CONNECTIONS_PER_USER: S, BFF_SSE_MAX_LIFETIME_MS: S, BFF_READS_PER_USER: S, BFF_BODY_LIMIT_BYTES: '134217728',
  BFF_PASSWORD_HASH_CONCURRENCY: S, BFF_PASSWORD_HASH_QUEUE: S, BFF_QUOTA_TASKS_PER_USER: S, BFF_QUOTA_PROJECTS_PER_USER: S, BFF_PG_POOL_SIZE: S,
  BFF_PG_STATEMENT_TIMEOUT_MS: '2147483646', BFF_PG_QUERY_RESPONSE_TIMEOUT_MS: T, BFF_PG_IDLE_IN_TX_TIMEOUT_MS: T, BFF_PG_CONNECT_TIMEOUT_MS: T, BFF_PG_IDLE_TIMEOUT_MS: T,
  BFF_PG_MAX_LIFETIME_SECONDS: '2147483', BFF_IDLE_TIMEOUT_SECONDS: '255', BFF_EXPECTED_REPLICAS: S,
  ...Object.fromEntries(RULES.flatMap((r) => [[`BFF_RATE_LIMIT_${r}`, S], [`BFF_RATE_LIMIT_${r}_WINDOW_MS`, S]])),
};
async function boot(env: Record<string, string>) {
  const child = Bun.spawn([process.execPath, '--no-env-file', 'src/index.ts'], { cwd: `${import.meta.dir}/..`, env: { NODE_ENV: 'test', BFF_LOG_FORMAT: 'json', BFF_PORT: '0', BFF_MIGRATE_ON_BOOT: 'false', DATABASE_URL: pgAppTestUrl, ...env }, stdout: 'pipe', stderr: 'pipe' });
  const lines: Record<string, unknown>[] = []; const read = async (s: ReadableStream<Uint8Array>) => { let b = ''; for await (const c of s.pipeThrough(new TextDecoderStream())) { b += c; const p = b.split('\n'); b = p.pop() ?? ''; for (const l of p) if (l) { try { lines.push(JSON.parse(l)); } catch { lines.push({ level: 'raw', message: l }); } } } };
  void read(child.stdout); void read(child.stderr);
  for (let i = 0; i < 400 && child.exitCode === null && !lines.some((l) => l.message === 'server_started'); i++) await Bun.sleep(25);
  const started = lines.find((l) => l.message === 'server_started');
  return { child, lines, base: started ? `http://127.0.0.1:${started.port}` : null };
}
const J = { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' };
const jar = (r: Response) => r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
async function flow(name: string, env: Record<string, string>) {
  const db = await testDatabase(); await testRedis();
  const { child, lines, base } = await boot(env);
  if (!base) { await child.exited; say(`${name}: 기동 안 함 exit ${child.exitCode} 줄 ${lines.length} ${String(lines[0]?.message)} | ${String(lines[0]?.field_message)}`); return; }
  const out: string[] = [];
  const post = (path: string, body: unknown, cookie = '') => fetch(`${base}/trpc/${path}`, { method: 'POST', headers: { ...J, cookie }, body: JSON.stringify(body) });
  const get = (path: string, input: unknown, cookie: string) => fetch(`${base}/trpc/${path}?input=${encodeURIComponent(JSON.stringify(input))}`, { headers: { cookie } });
  out.push(`ready ${(await fetch(`${base}/ready`)).status}`);
  const up = await post('auth.signup', { email: 'a@b.co', password: 'correct horse 1', name: 'a' }); let c = jar(up);
  out.push(`가입 ${up.status} ${up.headers.getSetCookie().map((x) => /Max-Age=\d+/.exec(x)?.[0]).join(',')}`);
  const re = await post('auth.refresh', {}, c); out.push(`갱신 ${re.status}`);
  const again = await post('auth.refresh', {}, c); out.push(`옛 토큰 ${again.status}`);
  if (re.ok) c = jar(re);
  const re2 = await post('auth.refresh', {}, c); out.push(`이어서 갱신 ${re2.status}`); if (re2.ok) c = jar(re2);
  const lo = await post('auth.login', { email: 'a@b.co', password: 'correct horse 1' }); out.push(`로그인 ${lo.status}`);
  const t = (i: number) => post('task.create', { title: `t${i}`, date: '2026-12-24', startAt: '09:00', durationMin: 30 }, c);
  out.push(`만들기 ${(await Promise.all([1, 2, 3, 4, 5].map(t))).map((r) => r.status).join(',')}`);
  out.push(`읽기 ${(await Promise.all([1, 2, 3, 4, 5, 6].map(() => get('task.range', { from: '2026-12-24', to: '2026-12-24' }, c)))).map((r) => r.status).join(',')}`);
  const sse = await fetch(`${base}/sync/events`, { headers: { cookie: c } }); const reader = sse.body!.getReader(); const first = await reader.read(); let more = '열려 있음';
  void reader.read().then((r) => { more = r.done ? '닫힘' : 'ping 등'; }); await Bun.sleep(1500); out.push(`SSE ${sse.status} ${JSON.stringify(new TextDecoder().decode(first.value).slice(0, 24))} 1.5초 뒤 ${more}`);
  const { rows } = await sql<{ n: string }>`select count(*)::text n from pg_stat_activity where usename = 'tooday_app_test'`.execute(db); out.push(`앱 연결 ${rows[0]?.n}`);
  const redis = await (async () => { const { RedisClient } = await import('bun'); const r = new RedisClient(process.env.REDIS_TEST_URL!); await r.send('SELECT', ['14']); const keys = (await r.keys('*')) as string[]; const ttl: string[] = []; for (const k of keys) ttl.push(`${k.split(':')[0]}:${k.split(':')[1]?.slice(0, 9)}=${await r.pttl(k)}`); r.close(); return ttl; })(); if (env.REDIS_URL) out.push(`Redis TTL ${redis.join(' ')}`);
  child.kill('SIGTERM'); const end = await Promise.race([child.exited, Bun.sleep(4000).then(() => '4초 안 안 끝남')]); out.push(`SIGTERM ${end}`); child.kill('SIGKILL');
  const bad = lines.filter((l) => l.level !== 'info').map((l) => `${l.message}:${String(l.field_message ?? l.rule ?? '').slice(0, 90)}`);
  say(`${name}: ${out.join(' | ')} | 경고·오류 ${[...new Set(bad)].join(' ; ') || '없음'}`);
}
it('e2e', async () => {
  const r = { REDIS_URL: `${process.env.REDIS_TEST_URL}/14` };
  if (OLD) { for (const [k, v] of [['BFF_ACCESS_TTL_MS', '34646400000'], ['BFF_BODY_LIMIT_BYTES', '134217729'], ['BFF_PORT', '65536'], ['BFF_REFRESH_IDLE_TTL_MS', '1e21'], ['BFF_REFRESH_REUSE_GRACE_MS', '1e21'], ['BFF_RATE_LIMIT_LOGIN_IP_WINDOW_MS', '1e21'], ['BFF_RATE_LIMIT_SIGNUP_IP_WINDOW_MS', '1e21']] as const) { await flow(`[main] ${k}=${v} DB`, { [k]: v }); await flow(`[main] ${k}=${v} Redis`, { ...r, [k]: v }); } return; }
  await flow('모두 상한, DB', MAX); await flow('모두 상한, Redis', { ...MAX, ...r }); await flow('기본값, Redis', r);
  for (const [k, v] of [['BFF_ACCESS_TTL_MS', '34560000001'], ['BFF_BODY_LIMIT_BYTES', '134217729'], ['BFF_PORT', '65536'], ['BFF_PG_CONNECT_TIMEOUT_MS', '2147483648'], ['BFF_SHUTDOWN_TIMEOUT_MS', '1e21']] as const) await flow(`${k}=${v}`, { [k]: v });
  for (const [k, v] of [['BFF_REFRESH_ABSOLUTE_TTL_MS', '34560000001'], ['BFF_PG_IDLE_TIMEOUT_MS', '2147483648'], ['BFF_PORT', '65536'], ['BFF_SHUTDOWN_TIMEOUT_MS', '1e21']] as const) {
    const p = Bun.spawnSync([process.execPath, '--no-env-file', 'src/revoke-user-sessions.ts', '--all-users'], { cwd: `${import.meta.dir}/..`, env: { NODE_ENV: 'test', BFF_LOG_FORMAT: 'json', DATABASE_URL: pgAppTestUrl, [k]: v } });
    const o = `${p.stdout}${p.stderr}`.trim().split('\n'); say(`revoke-sessions ${k}: exit ${p.exitCode} 줄 ${o.length} ${o.map((l) => { const x = JSON.parse(l); return `${x.message}|${x.field_message ?? ''}`; }).join(' ; ')}`);
  }
  const m = Bun.spawnSync([process.execPath, '--no-env-file', 'src/migrate.ts'], { cwd: `${import.meta.dir}/..`, env: { NODE_ENV: 'test', BFF_LOG_FORMAT: 'json', DATABASE_URL: process.env.PG_TEST_URL!, BFF_PORT: '65536', BFF_PG_CONNECT_TIMEOUT_MS: '2147483648' } }); say(`migrate 상한 넘은 설정과 함께: exit ${m.exitCode} ${JSON.parse(m.stdout.toString().trim().split('\n').at(-1)!).message}`);
}, 200_000);
