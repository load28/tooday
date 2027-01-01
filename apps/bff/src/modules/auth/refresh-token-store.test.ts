import { describe, expect, it } from 'bun:test';
import { RedisClient } from 'bun';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { RedisWebTicketStore } from '#bff/modules/auth/adapters/redis-web-tickets';
import { SqlRefreshTokenStore, SqlUserStore, SqlWebTicketStore } from '#bff/modules/auth/adapters/sql';
import { createRefreshTokenStore, createWebTicketStore } from '#bff/modules/auth/refresh-token-store';
import { testDatabase } from '#bff/platform/db/testing';
import { DOMAIN_ERROR_CODES } from '#bff/platform/errors';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';
import { rejectionOf } from '#bff/platform/testing';

describe('createRefreshTokenStore — 백엔드 선택', () => {
  const config = { refreshIdleTtlMs: 60_000, refreshAbsoluteTtlMs: 120_000, refreshReuseGraceMs: 20_000 };

  it('Redis 클라이언트가 있으면 Redis 백엔드 + 스윕 불필요', async () => {
    // RedisClient는 첫 명령 전까지 접속하지 않으므로 서버 없이 구성만 검증한다.
    const redis = new RedisClient('redis://localhost:6379');
    const bundle = createRefreshTokenStore(config, { redis, db: await testDatabase() });
    redis.close();
    expect(bundle.backend).toBe('redis');
    expect(bundle.expiredTokenCleanerOn).toBeNull();
    expect(bundle.store).toBeInstanceOf(RedisRefreshTokenStore);
  });

  it('Redis 클라이언트가 없으면 SQL 백엔드 + 스윕 필요', async () => {
    const bundle = createRefreshTokenStore(config, { redis: null, db: await testDatabase() });
    expect(bundle.backend).toBe('sql');
    expect(bundle.expiredTokenCleanerOn).toBeFunction();
    expect(bundle.store).toBeInstanceOf(SqlRefreshTokenStore);
  });

  const expectLifetimesFromConfig = async (redis: RedisClient | null) => {
    const db = await testDatabase();
    const { id } = await new SqlUserStore(db).create({ email: 'a@tooday.app', password: 'pw', name: 'A', requestId: null });
    const { store } = createRefreshTokenStore(config, { redis, db });
    const { store: storeWithoutGrace } = createRefreshTokenStore({ ...config, refreshReuseGraceMs: 0 }, { redis, db });

    const issued = await store.issue(id);
    expect(issued.expiresAt - issued.sessionCreatedAt).toBe(config.refreshIdleTtlMs);
    expect(issued.absoluteExpiresAt - issued.sessionCreatedAt).toBe(config.refreshAbsoluteTtlMs);
    await store.rotate(issued.token);
    expect(await rejectionOf(store.rotate(issued.token))).toMatchObject({ code: DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED });
    expect(await storeWithoutGrace.rotate(issued.token)).toBeNull();
  };

  it('SQL 저장소는 설정의 두 수명과 유예를 제자리에 쓴다 (T355)', () => expectLifetimesFromConfig(null));

  it.skipIf(!redisTestUrl)('Redis 저장소는 설정의 두 수명과 유예를 제자리에 쓴다 (T355)', async () =>
    expectLifetimesFromConfig(await testRedis()),
  );

  it('동시 갱신 유예를 빠뜨리면 타입 오류다', async () => {
    const db = await testDatabase();
    const { refreshReuseGraceMs, ...withoutGrace } = config;
    const { refreshIdleTtlMs: idleTtlMs, refreshAbsoluteTtlMs: absoluteTtlMs } = config;
    // @ts-expect-error
    expect(createRefreshTokenStore(withoutGrace, { redis: null, db })).toBeDefined();
    // @ts-expect-error
    expect(new SqlRefreshTokenStore({ db, idleTtlMs, absoluteTtlMs })).toBeDefined();
    const redis = new RedisClient('redis://localhost:6379');
    // @ts-expect-error
    expect(new RedisRefreshTokenStore({ redis, idleTtlMs, absoluteTtlMs })).toBeDefined();
    redis.close();
  });
});

describe('createWebTicketStore — 백엔드 선택 (T422)', () => {
  it('Redis 클라이언트가 있으면 Redis, 없으면 SQL에 표를 둔다', async () => {
    const db = await testDatabase();
    const redis = new RedisClient('redis://localhost:6379');
    expect(createWebTicketStore({ redis, db })).toBeInstanceOf(RedisWebTicketStore);
    redis.close();
    expect(createWebTicketStore({ redis: null, db })).toBeInstanceOf(SqlWebTicketStore);
  });
});
