import { afterAll, beforeAll, test } from 'bun:test';
import { lockedJobRunner } from '#bff/platform/db/job-lock';
import { createPostgresDatabase } from '#bff/platform/db/postgres';
import { pgAppTestUrl, testDatabase } from '#bff/platform/db/testing';
import { silentLogger } from '#bff/platform/testing';
import { startPeriodicJob } from '#bff/platform/periodic-job';
import { sql } from 'kysely';

beforeAll(() => testDatabase().then(() => {}));
afterAll(() => {});

for (const poolSize of [1, 2, 3, 4, 10]) {
  test(`pool ${poolSize}`, async () => {
    const db = createPostgresDatabase({
      url: pgAppTestUrl,
      poolSize,
      timeouts: { statementTimeoutMs: 10_000, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 2_000, queryResponseTimeoutMs: 30_000 },
      logger: silentLogger,
    });
    const results: string[] = [];
    const jobs = ['a', 'b', 'c'].map((name) =>
      startPeriodicJob({
        name: `pool-${poolSize}-${name}`,
        intervalMs: 600_000,
        failureEvent: 'failed',
        logger: { ...silentLogger, error: (event, fields) => void results.push(`${name}:${event}:${JSON.stringify(fields)}`) },
        runJob: lockedJobRunner(db),
        work: async () => {
          await sql`select 1`.execute(db);
          results.push(`${name}:ran`);
        },
      }),
    );
    const started = Date.now();
    await Promise.all(jobs.map((job) => job.runNow()));
    for (const job of jobs) job.stop();
    console.log(`POOL ${poolSize} ${Date.now() - started}ms ${results.join(' | ')}`);
    await db.destroy();
  }, 30_000);
}
