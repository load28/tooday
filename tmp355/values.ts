import { sign } from 'hono/jwt';
const PG = process.env.PG_TEST_URL ?? '';
const REDIS = process.env.REDIS_TEST_URL ?? '';
const filler = (c: string) => `${c}-not-a-secret-`.repeat(3);
const CHANGED = {
  BFF_ACCESS_TTL_MS: '111000', BFF_REFRESH_IDLE_TTL_MS: '222000', BFF_REFRESH_ABSOLUTE_TTL_MS: '333000', BFF_REFRESH_REUSE_GRACE_MS: '4400',
  BFF_SESSION_CUTOFF_CACHE_TTL_MS: '5500', BFF_PASSWORD_HASH_CONCURRENCY: '3', BFF_PASSWORD_HASH_QUEUE: '17', BFF_EXPECTED_REPLICAS: '6',
  BFF_SHUTDOWN_DRAIN_DELAY_MS: '1234', BFF_SHUTDOWN_TIMEOUT_MS: '9876', BFF_SHUTDOWN_SSE_SPREAD_MS: '789', BFF_IDLE_TIMEOUT_SECONDS: '99',
  BFF_JWT_SECRET: filler('a'), BFF_JWT_SECRET_PREVIOUS: filler('b'), BFF_EMAIL_HASH_SECRET: filler('c'),
};
const PROD = {
  NODE_ENV: 'production', BFF_ALLOWED_ORIGINS: 'https://web.test', BFF_TRUSTED_PROXY_HOPS: '1', BFF_EXPECTED_REPLICAS: '2', BFF_PG_POOL_SIZE: '10',
  BFF_JWT_SECRET: filler('d'), BFF_EMAIL_HASH_SECRET: filler('e'),
};
const cases: Record<string, Record<string, string>> = {
  'dev-memory': {}, 'dev-redis': { REDIS_URL: REDIS }, 'changed-memory': CHANGED, 'changed-redis': { ...CHANGED, REDIS_URL: REDIS },
  'prod-redis': { ...PROD, REDIS_URL: REDIS }, 'prod-previous': { ...PROD, REDIS_URL: REDIS, BFF_JWT_SECRET_PREVIOUS: filler('f') },
};
const dir = `${import.meta.dir}/../apps/bff`;
const DEV = /const DEV_JWT_\w+ = '([^']+)'/.exec(await Bun.file(`${dir}/src/platform/config/secrets.ts`).text())?.[1] ?? '';
const claims = (token: string) => JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString());
const drop = /"(timestamp|time|instance|requestId|userId|port|durationMs|pid)":("[^"]*"|\d+),?/g;
for (const [name, extra] of Object.entries(cases)) {
  const env = { PATH: process.env.PATH ?? '', NODE_ENV: 'test', BFF_LOG_FORMAT: 'json', BFF_PORT: '0', DATABASE_URL: PG, BFF_MIGRATE_ON_BOOT: 'false', ...extra };
  const child = Bun.spawn(['bun', '--no-env-file', '--preload', `${import.meta.dir}/preload.ts`, 'src/index.ts'], { cwd: dir, env, stdout: 'pipe', stderr: 'pipe' });
  let out = '';
  const read = async (s: ReadableStream<Uint8Array>) => { for await (const c of s.pipeThrough(new TextDecoderStream())) out += c; };
  const done = Promise.all([read(child.stdout), read(child.stderr)]);
  for (let i = 0; i < 200 && !/"server_started"/.test(out); i += 1) await Bun.sleep(50);
  const port = /"message":"server_started".*"port":(\d+)/.exec(out)?.[1];
  const result: unknown[] = [];
  const base = `http://127.0.0.1:${port}/trpc`;
  const headers = { 'content-type': 'application/json', 'x-client': 'native', 'x-forwarded-for': '203.0.113.9' };
  try {
    const res = await fetch(`${base}/auth.signup`, {
      method: 'POST', headers, body: JSON.stringify({ email: `${name}@values.test`, password: 'correct-horse-battery', name: 'v' }),
    });
    const text = await res.text();
    const token = /"accessToken":"([^"]+)"/.exec(text)?.[1] ?? '';
    const { iat, exp, sub, sid } = claims(token);
    result.push(['access-ttl-s', exp - iat]);
    const me = async (t: string) => (await fetch(`${base}/auth.getCurrentUser`, { headers: { ...headers, authorization: `Bearer ${t}` } })).status;
    result.push(['me', await me(token)]);
    const current = (env as Record<string, string>).BFF_JWT_SECRET ?? DEV;
    result.push(['me-current', await me(await sign({ sub, sid, iat, exp }, current, 'HS256'))]);
    result.push(['me-previous', await me(await sign({ sub, sid, iat, exp }, (env as Record<string, string>).BFF_JWT_SECRET_PREVIOUS ?? 'none-none', 'HS256'))]);
    result.push(['me-email-secret', await me(await sign({ sub, sid, iat, exp }, (env as Record<string, string>).BFF_EMAIL_HASH_SECRET ?? 'none-none', 'HS256'))]);
  } catch (error) {
    result.push(['error', String(error).slice(0, 200)]);
  }
  child.kill('SIGTERM');
  await child.exited;
  await done;
  console.log(`## ${name} exit ${child.exitCode} ${JSON.stringify(result)}`);
  for (const line of out.split('\n').filter((l) => l && !l.includes('"message":"request"')).map((l) => l.replace(drop, '')).sort()) console.log(`${name} ${line}`);
  if (name.startsWith('prod')) continue;
  const tool = Bun.spawnSync(['bun', '--no-env-file', 'src/revoke-user-sessions.ts', '--all-users'], { cwd: dir, env });
  console.log(`## ${name} tool exit ${tool.exitCode}`);
  for (const line of `${tool.stdout}${tool.stderr}`.split('\n').filter(Boolean).map((l) => l.replace(drop, '')).sort()) console.log(`${name} tool ${line}`);
}
