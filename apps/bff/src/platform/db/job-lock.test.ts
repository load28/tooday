import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { withJobLock } from '#bff/platform/db/job-lock';
import { createPostgresDatabase } from '#bff/platform/db/postgres';
import { pgAppTestUrl, testDatabase } from '#bff/platform/db/testing';
import { silentLogger } from '#bff/platform/testing';

const timeouts = {
  statementTimeoutMs: 10_000,
  idleInTransactionTimeoutMs: 10_000,
  connectTimeoutMs: 5_000,
  queryResponseTimeoutMs: 30_000,
};

// 두 Pod를 흉내 낸다 — 각자 풀을 가진 두 연결.
describe('withJobLock (T059, PostgreSQL)', () => {
  const podA = createPostgresDatabase({ url: pgAppTestUrl, poolSize: 2, timeouts, logger: silentLogger });
  const podB = createPostgresDatabase({ url: pgAppTestUrl, poolSize: 2, timeouts, logger: silentLogger });
  beforeAll(() => testDatabase().then(() => {}));
  afterAll(async () => {
    await podA.destroy();
    await podB.destroy();
  });

  it('동시에 시작하면 한 곳만 실행하고 다른 곳은 건너뛴다', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let runs = 0;
    const first = withJobLock(podA, 'test-job', async () => {
      runs += 1;
      await gate;
      return 'a';
    });
    // A가 잠금을 잡을 시간을 준다
    await Bun.sleep(100);
    const second = await withJobLock(podB, 'test-job', async () => {
      runs += 1;
      return 'b';
    });
    release();
    expect(second).toEqual({ ran: false });
    expect(await first).toEqual({ ran: true, value: 'a' });
    expect(runs).toBe(1);
  });

  it('작업이 끝나거나 실패하면 잠금을 풀어 다음 실행이 가능하다', async () => {
    await expect(
      withJobLock(podA, 'test-job-2', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await withJobLock(podB, 'test-job-2', async () => 'ok')).toEqual({ ran: true, value: 'ok' });
  });
});
