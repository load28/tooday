import { describe, expect, it, setSystemTime } from 'bun:test';
import { sql } from 'kysely';
import * as v from 'valibot';
import { InMemoryWebTicketStore } from '#bff/modules/auth/adapters/memory';
import { RedisWebTicketStore } from '#bff/modules/auth/adapters/redis-web-tickets';
import { SqlWebTicketStore } from '#bff/modules/auth/adapters/sql';
import { describeWebTicketContract } from '#bff/modules/auth/adapters/web-ticket-contract';
import { hashWebTicket, type StoredWebTicket } from '#bff/modules/auth/web-ticket';
import { testDatabase } from '#bff/platform/db/testing';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';

const scanReplySchema = v.tuple([v.string(), v.array(v.string())]);

describe('InMemoryWebTicketStore', () => {
  describeWebTicketContract({
    makeStore: async () => {
      const tickets = new Map<string, StoredWebTicket>();
      return { store: new InMemoryWebTicketStore(tickets), storedText: async () => JSON.stringify([...tickets]) };
    },
  });
});

describe('SqlWebTicketStore', () => {
  describeWebTicketContract({
    makeStore: async () => {
      const db = await testDatabase();
      return {
        store: new SqlWebTicketStore(db),
        storedText: async () => JSON.stringify(await db.selectFrom('web_tickets').selectAll().execute()),
      };
    },
  });

  it('표를 낼 때 만료된 표를 100개까지 지우고, 살아 있는 표는 남긴다', async () => {
    const db = await testDatabase();
    const store = new SqlWebTicketStore(db);
    const parentSessionId = crypto.randomUUID();
    const counts = async () => {
      const rows = await db.selectFrom('web_tickets').select('expires_at').execute();
      const expired = rows.filter((row) => row.expires_at.getTime() <= Date.now()).length;
      return { expired, live: rows.length - expired };
    };
    const startedAt = Date.now();
    try {
      setSystemTime(new Date(startedAt));
      for (let index = 0; index < 150; index += 1) await store.issue(parentSessionId);
      setSystemTime(new Date(startedAt + 30_000));
      const alive = await store.issue(parentSessionId);
      setSystemTime(new Date(startedAt + 60_000));
      const fresh = await store.issue(parentSessionId);
      expect(await counts()).toEqual({ expired: 50, live: 2 });
      const last = await store.issue(parentSessionId);
      expect(await counts()).toEqual({ expired: 0, live: 3 });
      for (const ticket of [alive, fresh, last]) expect(await store.redeem(ticket)).toBe(parentSessionId);
    } finally {
      setSystemTime();
    }
  });

  it.each([
    { concurrent: 2, rounds: 100 },
    { concurrent: 10, rounds: 50 },
  ])(
    '살아 있는 표 사이에서 시각이 다른 $concurrent개가 동시에 내도 모두 성공한다',
    async ({ concurrent, rounds }) => {
      const db = await testDatabase();
      const store = new SqlWebTicketStore(db);
      const [live, expired] = [1_910, 90];
      const failures: unknown[] = [];
      try {
        for (let round = 0; round < rounds; round += 1) {
          await db.deleteFrom('web_tickets').execute();
          const base = Date.now();
          await sql`
          insert into web_tickets
          select md5(random()::text || g), gen_random_uuid(), ${new Date(base)}::timestamptz + make_interval(secs => g / 1000.0)
          from generate_series(1, ${live + expired}::int) g
        `.execute(db);
          const issued = Array.from({ length: concurrent }, () => {
            setSystemTime(new Date(base + 1 + Math.floor(Math.random() * expired)));
            return store.issue(crypto.randomUUID());
          });
          setSystemTime();
          for (const result of await Promise.allSettled(issued)) if (result.status === 'rejected') failures.push(result.reason);
        }
      } finally {
        setSystemTime();
      }
      expect(failures).toEqual([]);
    },
    120_000,
  );
});

describe.skipIf(!redisTestUrl)('RedisWebTicketStore (통합 — Redis 필요)', () => {
  describeWebTicketContract({
    makeStore: async () => {
      const redis = await testRedis();
      const storedText = async () => {
        const stored: string[] = [];
        let cursor = '0';
        do {
          const [next, keys] = v.parse(scanReplySchema, await redis.send('SCAN', [cursor, 'COUNT', '1000']));
          for (const key of keys) stored.push(key, (await redis.get(key)) ?? '');
          cursor = next;
        } while (cursor !== '0');
        return stored.join('\n');
      };
      return { store: new RedisWebTicketStore(redis), storedText };
    },
  });

  it('표의 키는 해시로 두고 60초 뒤 Redis가 지운다', async () => {
    const redis = await testRedis();
    const ticket = await new RedisWebTicketStore(redis).issue(crypto.randomUUID());
    const ttl = Number(await redis.send('PTTL', [`web-ticket:${hashWebTicket(ticket)}`]));
    expect(ttl).toBeGreaterThan(55_000);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });
});
