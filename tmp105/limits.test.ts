import { it } from 'bun:test';
import { loadConfig } from '#bff/platform/config';
import { loadRuntimeConfig } from '#bff/platform/runtime-config';
import { serializeAccessCookie, serializeRefreshCookie } from '#bff/modules/auth/cookies';
import { createPostgresDatabase } from '#bff/platform/db/postgres';
import { createUserTurns } from '#bff/platform/user-turns';
import { silentLogger } from '#bff/platform/testing';
import { testApp, memoryStores } from '#bff/testing';
import { sql } from 'kysely';
const DAY = 86_400_000;
const url = process.env.PG_TEST_URL as string;
const say = (l: string) => console.log(`## ${l}`);
const tried = async (f: () => unknown) => { const at = performance.now(); try { const v = await f(); return `성공 ${String(v).slice(0, 80)} (${(performance.now() - at).toFixed(0)}ms)`; } catch (e) { return `실패 ${(e as Error).name}: ${(e as Error).message.slice(0, 110)} (${(performance.now() - at).toFixed(0)}ms)`; } };
it('상한', async () => {
  const cfg = (env: Record<string, string>) => loadConfig({ NODE_ENV: 'test', DATABASE_URL: url, ...env });
  for (const [name, days] of [['BFF_REFRESH_ABSOLUTE_TTL_MS', 400], ['BFF_REFRESH_ABSOLUTE_TTL_MS', 401], ['BFF_ACCESS_TTL_MS', 401]] as const) {
    const config = cfg({ [name]: String(days * DAY) });
    say(`${name} ${days}일: 쿠키 ${await tried(() => `${serializeAccessCookie({ config, token: 't' })}${serializeRefreshCookie({ config, token: 't' })}`)}`);
    const app = testApp({ config, ...memoryStores(config) });
    const res = await app.request('/trpc/auth.signup', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' }, body: JSON.stringify({ email: 'a@b.co', password: 'correct horse 1', name: 'a' }) });
    say(`   가입 ${res.status} ${(await res.text()).slice(0, 160)}`);
  }
  for (const [name, value] of [['BFF_PG_QUERY_RESPONSE_TIMEOUT_MS', 2 ** 31 - 1], ['BFF_PG_QUERY_RESPONSE_TIMEOUT_MS', 2 ** 31], ['BFF_PG_CONNECT_TIMEOUT_MS', 2 ** 31], ['BFF_PG_STATEMENT_TIMEOUT_MS', 2 ** 31], ['BFF_PG_IDLE_IN_TX_TIMEOUT_MS', 2 ** 31], ['BFF_PG_IDLE_TIMEOUT_MS', 2 ** 31], ['BFF_PG_MAX_LIFETIME_SECONDS', 2 ** 31]] as const) {
    const config = cfg({ [name]: String(value), ...(name === 'BFF_PG_STATEMENT_TIMEOUT_MS' ? { BFF_PG_QUERY_RESPONSE_TIMEOUT_MS: String(value + 1) } : {}) });
    const db = createPostgresDatabase({ url, poolSize: 2, timeouts: config.pgTimeouts, logger: silentLogger });
    let ok = 0; let last = ''; const pids = new Set<number>();
    for (let i = 0; i < 20; i++) { try { const { rows } = await sql<{ pid: number }>`select pg_backend_pid() as pid, pg_sleep(0.005)`.execute(db); pids.add(rows[0]?.pid ?? 0); ok++; } catch (e) { last = `${(e as Error).name}: ${(e as Error).message}`; } await Bun.sleep(5); }
    say(`${name}=${value}: 질의 20개 중 성공 ${ok}, 쓴 연결 ${pids.size} ${last.slice(0, 140)}`);
    if (name === 'BFF_PG_STATEMENT_TIMEOUT_MS') { const turns = createUserTurns({ concurrency: 1, maxWaitMs: config.pgTimeouts.statementTimeoutMs }); void turns.run('u', () => Bun.sleep(100)); say(`   차례 기다리기 ${await tried(() => turns.run('u', async () => 'ok'))}`); }
    await db.destroy();
  }
  for (const v of [2 ** 31 - 1, 2 ** 31, 2 ** 40]) { const at = performance.now(); const r = await Promise.race([Bun.sleep(v).then(() => '끝남'), new Promise((ok) => setTimeout(() => ok('기다림'), 300))]); say(`Bun.sleep(${v}): ${r} ${(performance.now() - at).toFixed(0)}ms`); const t0 = performance.now(); const q = await Promise.race([new Promise((ok) => setTimeout(() => ok('끝남'), v)), new Promise((ok) => setTimeout(() => ok('기다림'), 300))]); say(`setTimeout(${v}): ${q} ${(performance.now() - t0).toFixed(0)}ms`); }
  say(`runtime ${JSON.stringify(loadRuntimeConfig({ NODE_ENV: 'test', BFF_SHUTDOWN_TIMEOUT_MS: String(2 ** 31), BFF_SHUTDOWN_DRAIN_DELAY_MS: String(2 ** 31) }))}`);
  for (const p of [65535, 65536]) say(`BFF_PORT ${p}: ${await tried(() => { const s = Bun.serve({ port: cfg({ BFF_PORT: String(p) }).port, fetch: () => new Response('') }); const { port } = s; void s.stop(true); return port; })}`);
  if (process.env.REDIS_TEST_URL) { const { RedisClient } = await import('bun'); const r = new RedisClient(process.env.REDIS_TEST_URL); for (const v of [2 ** 40, Number.MAX_SAFE_INTEGER, 1e21]) { await r.set('x', '1'); say(`PEXPIRE ${v}: ${await tried(() => r.send('PEXPIRE', ['x', String(v)]))}`); } r.close(); }
}, 60_000);
