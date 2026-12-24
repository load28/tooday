import { it } from 'bun:test';
import { sql } from 'kysely';
import { ensureAppLogin } from '#bff/platform/db/app-login';
import { ownerDatabase, pgTestUrl, testDatabase } from '#bff/platform/db/testing';
import { startFreezableProxy } from '#bff/platform/redis/testing';

const label = process.env.LABEL ?? 'new';
const say = (t: string) => console.log(`## [${label}] ${t}`);
const ROLE = 'tooday_app_rev';
const PW = crypto.randomUUID();
const roleUrl = () => { const u = new URL(pgTestUrl); u.username = ROLE; u.password = PW; return u.toString(); };

async function boot(url: string, env: Record<string, string> = {}) {
  const child = Bun.spawn([process.execPath, '--no-env-file', 'src/index.ts'], { cwd: `${import.meta.dir}/..`, env: { NODE_ENV: 'test', BFF_LOG_FORMAT: 'json', BFF_PORT: '0', BFF_MIGRATE_ON_BOOT: 'false', BFF_SHUTDOWN_DRAIN_DELAY_MS: '0', DATABASE_URL: url, ...env }, stdout: 'pipe', stderr: 'inherit' });
  const logs: string[] = [];
  const up = Promise.withResolvers<number>();
  void (async () => { let b = ''; for await (const c of child.stdout.pipeThrough(new TextDecoderStream())) { b += c; const parts = b.split('\n'); b = parts.pop() ?? ''; for (const l of parts) { logs.push(l); const m = /"server_started".*"port":(\d+)/.exec(l); if (m) up.resolve(Number(m[1])); } } up.reject(new Error(logs.join('\n'))); })();
  const port = await up.promise;
  const ready = async () => { const s = performance.now(); const r = await fetch(`http://127.0.0.1:${port}/ready`, { signal: AbortSignal.timeout(8000) }).then((x) => x.status, (e) => e.name); return `${r}/${Math.round(performance.now() - s)}ms`; };
  const warns = () => { const n: Record<string, number> = {}; for (const l of logs) { try { const r = JSON.parse(l); if (r.level !== 'info') { const k = [r.message, r.code, r.timeoutMs].filter(Boolean).join(' '); n[k] = (n[k] ?? 0) + 1; } } catch {} } return JSON.stringify(n); };
  return { child, ready, warns, logs, port };
}
async function setup() {
  await testDatabase();
  const owner = await ownerDatabase();
  await ensureAppLogin(owner, { user: ROLE, password: PW } as never);
  const count = async () => Number((await sql<{ n: string }>`select count(*) as n from pg_stat_activity where usename = ${ROLE}`.execute(owner)).rows[0]!.n);
  const kill = () => sql`select pg_terminate_backend(pid) from pg_stat_activity where usename = ${ROLE}`.execute(owner);
  const raw = (q: string) => sql.raw(q).execute(owner);
  return { owner, count, kill, raw };
}
const series = async (f: () => Promise<string>, n: number, gap = 200) => { const out: string[] = []; for (let i = 0; i < n; i++) { out.push(await f()); await Bun.sleep(gap); } return out.join(' '); };

it('한도', async () => {
  const { count, kill, raw } = await setup();
  const b = await boot(roleUrl());
  await Bun.sleep(1500);
  say(`한도: 켠 뒤 연결 ${await count()}`);
  await raw(`alter role ${ROLE} connection limit 1`);
  say(`한도 찬 채 첫 점검: ${await series(b.ready, 3)}`);
  await raw(`alter role ${ROLE} connection limit 150`);
  say(`한도 푼 뒤: ${await series(b.ready, 3)} 연결 ${await count()}`);
  await raw(`alter role ${ROLE} connection limit 0`);
  say(`붙어 있는 채 한도 0: ${await series(b.ready, 3)}`);
  await kill(); await Bun.sleep(300);
  say(`모두 끊고 한도 0: ${await series(b.ready, 3)}`);
  await raw(`alter role ${ROLE} connection limit 150`);
  say(`다시 풂: ${await series(b.ready, 3)}`);
  await raw(`alter role ${ROLE} nologin`); await kill(); await Bun.sleep(300);
  say(`로그인 막고 끊음: ${await series(b.ready, 3)}`);
  await raw(`alter role ${ROLE} login`);
  say(`다시 염: ${await series(b.ready, 3)}`);
  await raw(`alter role ${ROLE} password 'other-${crypto.randomUUID()}'`);
  say(`비밀번호만 바꿈: ${await series(b.ready, 3)}`);
  await kill(); await Bun.sleep(300);
  say(`비밀번호 바꾸고 끊음: ${await series(b.ready, 3)}`);
  await raw(`alter role ${ROLE} password '${PW}'`);
  say(`되돌림: ${await series(b.ready, 3)}`);
  say(`살아 있나 ${b.child.exitCode === null} 경고 ${b.warns()}`);
  b.child.kill('SIGTERM'); await b.child.exited;
}, 90_000);

it('연결 수', async () => {
  const { owner, count } = await setup();
  await owner.transaction().execute(async (blocker) => {
    await sql`lock table refresh_tokens, tasks, audit_events, users in access exclusive mode`.execute(blocker);
    const b = await boot(roleUrl(), { BFF_PG_POOL_SIZE: '10' });
    const posts = Array.from({ length: 30 }, (_, i) => fetch(`http://127.0.0.1:${b.port}/trpc/auth.login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' }, body: JSON.stringify({ email: `n${i}@tooday.app`, password: 'correct-horse-battery' }) }).then((r) => r.status, () => 0));
    let most = 0; const seen: string[] = [];
    for (let i = 0; i < 12; i++) { const r = await Promise.all(Array.from({ length: 8 }, () => b.ready())); seen.push(...r.map((x) => x.split('/')[0]!)); most = Math.max(most, await count()); await Bun.sleep(200); }
    say(`풀이 찬 동안 겹친 점검 ${seen.length}개 가운데 200 ${seen.filter((x) => x === '200').length}개, 연결 최대 ${most}`);
    b.child.kill('SIGKILL'); await b.child.exited; await Promise.all(posts);
  });
}, 90_000);

for (const [name, frozen, checks, drain] of [['평소', false, 0, 0], ['점검 셋이 도는 중', false, 3, 0], ['얼린 연결', true, 0, 0], ['얼린 연결에 점검 셋', true, 3, 0], ['얼린 연결에 점검 셋, drain 1초', true, 3, 1000]] as const) {
  it(`종료 ${name}`, async () => {
    await setup();
    const proxy = startFreezableProxy(roleUrl());
    const b = await boot(proxy.url, { BFF_SHUTDOWN_DRAIN_DELAY_MS: String(drain) });
    await b.ready(); await Bun.sleep(1000);
    if (frozen) proxy.freezeExisting();
    const pending = Array.from({ length: checks }, () => b.ready());
    await Bun.sleep(100);
    const s = performance.now();
    b.child.kill('SIGTERM');
    const code = await Promise.race([b.child.exited, Bun.sleep(60_000).then(() => 'stuck')]);
    say(`종료 ${name}: ${Math.round(performance.now() - s)}ms 코드 ${code}; 점검 ${(await Promise.all(pending)).join(' ')}; ${b.logs.filter((l) => l.includes('shutdown_completed')).map((l) => /"forced":\w+/.exec(l)?.[0]).join()} 경고 ${b.warns()}`);
    proxy.stop();
  }, 90_000);
}

it('회복', async () => {
  await setup();
  for (const gap of [300, 1000, 1900]) {
    const proxy = startFreezableProxy(roleUrl());
    const b = await boot(proxy.url);
    await b.ready();
    proxy.freezeExisting();
    const list: Promise<string>[] = [];
    for (let i = 0; i < Math.ceil(6000 / gap); i++) { const at = i * gap; list.push(b.ready().then((r) => `${at}:${r}`)); await Bun.sleep(gap); }
    say(`얼린 뒤 ${gap}ms마다: ${(await Promise.all(list)).join(' ')} 경고 ${b.warns()}`);
    b.child.kill('SIGKILL'); await b.child.exited; proxy.stop();
  }
}, 90_000);
