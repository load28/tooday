import { describe, expect, it } from 'bun:test';
import { RedisClient } from 'bun';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { SqlRefreshTokenStore } from '#bff/modules/auth/adapters/sql';
import { createRefreshTokenStore } from '#bff/modules/auth/refresh-token-store';
import { testDatabase } from '#bff/platform/db/testing';

describe('createRefreshTokenStore — 백엔드 선택', () => {
  const base = async () => ({ db: await testDatabase(), idleTtlMs: 60_000, absoluteTtlMs: 120_000, reuseGraceMs: 20_000 });

  it('Redis 클라이언트가 있으면 Redis 백엔드 + 스윕 불필요', async () => {
    // RedisClient는 첫 명령 전까지 접속하지 않으므로 서버 없이 구성만 검증한다.
    const redis = new RedisClient('redis://localhost:6379');
    const bundle = createRefreshTokenStore({ redis, ...(await base()) });
    redis.close();
    expect(bundle.backend).toBe('redis');
    expect(bundle.expiredTokenCleanerOn).toBeNull();
    expect(bundle.store).toBeInstanceOf(RedisRefreshTokenStore);
  });

  it('Redis 클라이언트가 없으면 SQL 백엔드 + 스윕 필요', async () => {
    const bundle = createRefreshTokenStore({ redis: null, ...(await base()) });
    expect(bundle.backend).toBe('sql');
    expect(bundle.expiredTokenCleanerOn).toBeFunction();
    expect(bundle.store).toBeInstanceOf(SqlRefreshTokenStore);
  });

  it('동시 갱신 유예를 빠뜨리면 타입 오류다', async () => {
    const { db, idleTtlMs, absoluteTtlMs } = await base();
    // @ts-expect-error
    expect(createRefreshTokenStore({ redis: null, db, idleTtlMs, absoluteTtlMs })).toBeDefined();
    // @ts-expect-error
    expect(new SqlRefreshTokenStore({ db, idleTtlMs, absoluteTtlMs })).toBeDefined();
    const redis = new RedisClient('redis://localhost:6379');
    // @ts-expect-error
    expect(new RedisRefreshTokenStore({ redis, idleTtlMs, absoluteTtlMs })).toBeDefined();
    redis.close();
  });
});
