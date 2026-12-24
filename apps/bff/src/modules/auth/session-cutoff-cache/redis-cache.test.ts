import { describe, expect, it } from 'bun:test';
import { encodeSessionCutoff } from '#bff/modules/auth/session-cutoff-cache/cutoff-value';
import {
  DEFAULT_SESSION_CUTOFF_REDIS_TIMEOUT_MS,
  RedisSessionCutoffCache,
  SESSION_CUTOFF_KEY_PREFIX,
} from '#bff/modules/auth/session-cutoff-cache/redis-cache';
import { at, cacheContract, NONE, TTL_MS } from '#bff/modules/auth/session-cutoff-cache/testing';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';
import { rejectionOf } from '#bff/platform/testing';

describe('RedisSessionCutoffCache 명령', () => {
  it('키는 svs:{userId}이고, set만 단조 쓰기 스크립트를 EVALSHA로 보내며 get·fill은 GET·SET 그대로다', async () => {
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
    const key = 'svs:u1';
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

cacheContract(
  'RedisSessionCutoffCache',
  async () => {
    const redis = await testRedis();
    return {
      cache: new RedisSessionCutoffCache(redis, TTL_MS),
      pass: async (ms) => {
        for (const key of await redis.keys(`${SESSION_CUTOFF_KEY_PREFIX}*`)) {
          const left = Number(await redis.send('PTTL', [key]));
          if (left > 0) await redis.send('PEXPIRE', [key, String(left - ms)]);
        }
      },
    };
  },
  { skip: !redisTestUrl },
);
