import pg from 'pg';
const owner = process.env.DATABASE_URL as string;
const app = new URL(owner);
app.username = 'tooday_app_1';
app.password = crypto.randomUUID();
const appUrl = app.toString();
const rnd = () => crypto.randomUUID() + crypto.randomUUID();
const base = { ...process.env, NODE_ENV: 'production' };
const sh = (args: string[], env: Record<string, string>) =>
  Bun.spawn(args, { cwd: `${import.meta.dir}/..`, env: { ...base, ...env } as Record<string, string>, stdout: 'pipe', stderr: 'inherit' });
const job = sh(['bun', 'src/migrate.ts'], { APP_DATABASE_URL: appUrl });
console.log('JOB', await new Response(job.stdout).text(), await job.exited);
const admin = new pg.Client({ connectionString: owner });
await admin.connect();
await admin.query('alter role tooday_app_1 connection limit 6');
const { DATABASE_URL: _o, ...rest } = base;
const env = { DATABASE_URL: appUrl, REDIS_URL: process.env.REDIS_URL as string, BFF_PORT: '3999', BFF_ALLOWED_ORIGINS: 'https://web.example.com', BFF_TRUSTED_PROXY_HOPS: '1', BFF_JWT_SECRET: rnd(), BFF_EMAIL_HASH_SECRET: rnd(), BFF_LOG_FORMAT: 'json' };
const bff = sh(['bun', 'src/index.ts'], env);
const logs: string[] = [];
(async () => { for await (const c of bff.stdout) logs.push(...new TextDecoder().decode(c).split('\n').filter(Boolean)); })();
for (let i = 0; i < 60; i++) { if ((await fetch('http://127.0.0.1:3999/ready').catch(() => null))?.status === 200) break; await Bun.sleep(500); }
const held: pg.Client[] = [];
for (let i = 0; i < 6; i++) { const c = new pg.Client({ connectionString: appUrl }); c.on('error', () => {}); try { await c.connect(); held.push(c); } catch (e) { console.log('HOLD refused', (e as { code: string }).code, (e as Error).message); break; } }
console.log('held', held.length, (await admin.query("select usename, count(*)::int from pg_stat_activity where usename like 'tooday%' group by 1")).rows);
const before = logs.length;
const t = Date.now();
const res = await Promise.all(Array.from({ length: 30 }, async (_, i) => {
  const r = await fetch('http://127.0.0.1:3999/trpc/auth.login', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://web.example.com', 'x-forwarded-for': `10.1.0.${i}` }, body: JSON.stringify({ email: `a${i}@example.com`, password: 'pw-for-probe-only' }) });
  return [r.status, (await r.text()).slice(0, 160), Date.now() - t] as const;
}));
const count: Record<string, number> = {};
for (const [s] of res) count[s] = (count[s] ?? 0) + 1;
console.log('LOGIN', count, res.find(([s]) => s === 500));
const ready = await Promise.all(Array.from({ length: 30 }, async () => (await fetch('http://127.0.0.1:3999/ready')).status));
console.log('READY 30', ready.filter((s) => s === 503).length, '503');
await Bun.sleep(500);
const names: Record<string, number> = {};
for (const l of logs.slice(before)) { const m = JSON.parse(l); names[`${m.message}: ${m.field_message ?? ''}`] = (names[`${m.message}: ${m.field_message ?? ''}`] ?? 0) + 1; }
console.log('LOGS', names);
console.log('SAMPLE', logs.slice(before).find((l) => l.includes('trpc_internal_error')));
await admin.query("select pg_terminate_backend(pid) from pg_stat_activity where usename='tooday_app_1' and pid <> all($1)", [held.map((c) => (c as unknown as { processID: number }).processID)]);
while (held.length < 6) { const c = new pg.Client({ connectionString: appUrl }); c.on('error', () => {}); try { await c.connect(); held.push(c); } catch { break; } }
console.log('alone READY', (await fetch('http://127.0.0.1:3999/ready')).status);
const second = sh(['bun', 'src/index.ts'], { ...env, BFF_PORT: '3998' });
console.log('SECOND', (await new Response(second.stdout).text()).slice(0, 700), await second.exited);
for (const c of held) await c.end();
await Bun.sleep(300);
console.log('풀린 뒤 READY', (await fetch('http://127.0.0.1:3999/ready')).status);
bff.kill();
await admin.end();
process.exit(0);
