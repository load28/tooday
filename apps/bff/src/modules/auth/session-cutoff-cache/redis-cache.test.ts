import { describe, expect, it } from 'bun:test';
import { encodeSessionCutoff } from '#bff/modules/auth/session-cutoff-cache/cutoff-value';
import {
  DEFAULT_SESSION_CUTOFF_REDIS_TIMEOUT_MS,
  RedisSessionCutoffCache,
  SESSION_CUTOFF_KEY_PREFIX,
} from '#bff/modules/auth/session-cutoff-cache/redis-cache';
import { at, cacheContract, DELETED, NONE, TTL_MS } from '#bff/modules/auth/session-cutoff-cache/testing';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';
import { rejectionOf } from '#bff/platform/testing';

describe.skipIf(!redisTestUrl)('RedisSessionCutoffCache — Redis (통합 — Redis 필요)', () => {
  it('fill은 NX라 방금 덮어쓴 새 값을 옛 값으로 되돌리지 않고, 삭제 표시는 유지된다', async () => {
    const redis = await testRedis();
    const cache = new RedisSessionCutoffCache(redis, TTL_MS);
    await cache.fill('none', NONE);
    expect(await cache.get('none')).toEqual(NONE);
    await cache.set('u', at(200));
    await cache.fill('u', at(100));
    expect(await cache.get('u')).toEqual(at(200));
    await cache.set('gone', DELETED);
    expect(await cache.get('gone')).toEqual(DELETED);
  });
});

describe('RedisSessionCutoffCache 명령', () => {
  it('set만 단조 쓰기 스크립트를 EVALSHA로 보내고, get·fill은 GET·SET 그대로다', async () => {
    const calls: Array<[string, string[]]> = [];
    const cache = new RedisSessionCutoffCache(
      {
        send: async (command: string, args: string[]) => {
          calls.push([command, args]);
          return null;
        },
      },
      TTL_MS,
    );
    const key = `${SESSION_CUTOFF_KEY_PREFIX}u1`;
    await cache.get('u1');
    await cache.fill('u1', at(100));
    await cache.set('u1', at(200));
    expect(calls.map(([command, args]) => [command, command === 'EVALSHA' ? args.slice(1) : args])).toEqual([
      ['GET', [key]],
      ['SET', [key, encodeSessionCutoff(at(100)), 'PX', String(TTL_MS), 'NX']],
      ['EVALSHA', ['1', key, encodeSessionCutoff(at(200)), String(TTL_MS)]],
    ]);
  });
});

describe('RedisSessionCutoffCache 타임아웃 (T052 v1.3)', () => {
  it('응답이 상한(기본 250ms)을 넘으면 던져 호출자가 DB로 폴백하게 한다', async () => {
    expect(DEFAULT_SESSION_CUTOFF_REDIS_TIMEOUT_MS).toBe(250);
    const hanging = { send: () => new Promise<never>(() => {}) };
    const cache = new RedisSessionCutoffCache(hanging, TTL_MS, 30);
    expect(await rejectionOf(cache.get('u1'))).toMatchObject({ message: 'session cutoff redis timeout (30ms)' });
    expect(await rejectionOf(cache.fill('u1', NONE))).toMatchObject({ message: 'session cutoff redis timeout (30ms)' });
    expect(await rejectionOf(cache.set('u1', at(1)))).toMatchObject({ message: 'session cutoff redis timeout (30ms)' });
  });
});

cacheContract('RedisSessionCutoffCache', async () => new RedisSessionCutoffCache(await testRedis(), TTL_MS), {
  skip: !redisTestUrl,
});
