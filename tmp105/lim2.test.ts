import { it } from 'bun:test';
import { loadConfig } from '#bff/platform/config';
import { loadRuntimeConfig } from '#bff/platform/runtime-config';
import { createPostgresDatabase } from '#bff/platform/db/postgres';
import { createUserTurns } from '#bff/platform/user-turns';
import { silentLogger } from '#bff/platform/testing';
import { testApp, memoryStores } from '#bff/testing';
import { sql } from 'kysely';
const url = process.env.PG_TEST_URL as string; const say = (l: string) => console.log(`## ${l}`); const M = 2 ** 31 - 1;
it('상한', async () => {
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: url, BFF_PG_STATEMENT_TIMEOUT_MS: String(M - 1), BFF_PG_QUERY_RESPONSE_TIMEOUT_MS: String(M), BFF_PG_IDLE_IN_TX_TIMEOUT_MS: String(M), BFF_PG_CONNECT_TIMEOUT_MS: String(M), BFF_PG_IDLE_TIMEOUT_MS: String(M), BFF_PG_MAX_LIFETIME_SECONDS: '2147483', BFF_ACCESS_TTL_MS: '34560000000', BFF_REFRESH_ABSOLUTE_TTL_MS: '34560000000', BFF_REFRESH_IDLE_TTL_MS: String(Number.MAX_SAFE_INTEGER), BFF_REFRESH_REUSE_GRACE_MS: String(Number.MAX_SAFE_INTEGER), BFF_BODY_LIMIT_BYTES: String(Number.MAX_SAFE_INTEGER) });
  const db = createPostgresDatabase({ url, poolSize: 2, timeouts: config.pgTimeouts, logger: silentLogger });
  let ok = 0; const pids = new Set<number>(); let last = '';
  for (let i = 0; i < 20; i++) { try { const { rows } = await sql<{ pid: number }>`select pg_backend_pid() as pid`.execute(db); pids.add(rows[0]!.pid); ok++; } catch (e) { last = String(e); } await Bun.sleep(5); }
  const show = await sql<Record<string, string>>`select current_setting('statement_timeout') a, current_setting('idle_in_transaction_session_timeout') b`.execute(db);
  say(`모두 상한: 성공 ${ok}/20, 쓴 연결 ${pids.size} ${last} ${JSON.stringify(show.rows[0])}`); await db.destroy();
  const turns = createUserTurns({ concurrency: 1, maxWaitMs: config.pgTimeouts.statementTimeoutMs }); void turns.run('u', () => Bun.sleep(100)); say(`차례 ${await turns.run('u', async () => 'ok').catch(String)}`);
  const app = testApp({ config, ...memoryStores(config) });
  const res = await app.request('/trpc/auth.signup', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' }, body: JSON.stringify({ email: 'a@b.co', password: 'correct horse 1', name: 'a' }) });
  say(`가입 ${res.status} ${res.headers.getSetCookie().map((c) => /Max-Age=\d+/.exec(c)?.[0]).join(' ')}`);
  const again = await app.request('/trpc/auth.refresh', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000', cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') }, body: '{}' }); say(`갱신 ${again.status} ${(await again.text()).slice(0, 150)}`);
  for (const env of [{ BFF_PG_QUERY_RESPONSE_TIMEOUT_MS: '2147483648' }, { BFF_REFRESH_ABSOLUTE_TTL_MS: '34560000001' }, { BFF_PORT: '65536' }, { BFF_IDLE_TIMEOUT_SECONDS: '256' }, { BFF_SHUTDOWN_TIMEOUT_MS: '1e21' }, { BFF_RATE_LIMIT_LOGIN_IP_WINDOW_MS: '1e21' }]) try { loadConfig(env); loadRuntimeConfig(env); say('받음'); } catch (e) { say(String(e)); }
}, 30_000);
