import { sql } from 'kysely';
import { SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { SqlProjectStore, SqlTaskStore, SqlTaskSyncReader } from '#bff/modules/task/adapters/sql';
import { SqlUserReader } from '#bff/modules/user/adapters/sql';
import { InMemoryRefreshTokenStore } from '#bff/modules/auth/adapters/memory';
import { testConfig } from '#bff/platform/config/testing';
import { migrateToLatest } from '#bff/platform/db/migrate';
import { createPostgresDatabase, createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
import { createBoundedPasswordHasher } from '#bff/modules/auth/password';
import { testApp } from '#bff/testing';

const url = process.env.PG_TEST_URL as string;
const seen: Record<string, number> = {};
const count = (m: string, f?: Record<string, unknown>) => {
  const k = `${m}:${String(f?.message ?? '').slice(0, 60)}`;
  seen[k] = (seen[k] ?? 0) + 1;
};
const logger = { info: count, warn: count, error: count };
const config = testConfig({ accessTtlMs: 900_000, refreshIdleTtlMs: 900_000, refreshAbsoluteTtlMs: 900_000 });
const m = createPostgresMigrationDatabase({ url, timeouts: config.pgTimeouts, logger });
await migrateToLatest(m);
await sql`truncate table tasks, projects, refresh_tokens, users, audit_events cascade`.execute(m);
await m.destroy();
const db = createPostgresDatabase({ url, poolSize: 10, timeouts: config.pgTimeouts, logger });
const app = testApp({
  config,
  users: new SqlUserStore(db, createBoundedPasswordHasher({ concurrency: 4, queueLimit: 64, logger })),
  userReader: new SqlUserReader(db),
  refreshTokens: new InMemoryRefreshTokenStore({ idleTtlMs: 900_000, absoluteTtlMs: 900_000 }),
  tasks: new SqlTaskStore(db),
  projects: new SqlProjectStore(db),
  taskSync: new SqlTaskSyncReader(db),
  logger,
});
let peak = 0;
setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 50);
Bun.serve({ port: 3999, idleTimeout: 120, fetch: (req) => {
  if (new URL(req.url).pathname === '/seen') { const r = Response.json({ seen: { ...seen }, peakMb: Math.round(peak / 1e6) }); for (const k of Object.keys(seen)) delete seen[k]; peak = 0; return r; }
  return app.fetch(req);
} });
console.log('ready');
