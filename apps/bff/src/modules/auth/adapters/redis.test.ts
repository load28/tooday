import { beforeEach, describe, expect, it } from 'bun:test';
import type { RedisClient } from 'bun';
import { describeChildSessionContract } from '#bff/modules/auth/adapters/child-session-contract';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { describeOldFormatContract, describeRefreshKeyContract } from '#bff/modules/auth/adapters/refresh-key-contract';
import { hashRefreshToken, newSessionRefreshToken } from '#bff/modules/auth/refresh-token';
import { DOMAIN_ERROR_CODES } from '#bff/platform/errors';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';

const USER_ID = '00000000-0000-0000-0000-000000000001';
const TTL = { idleTtlMs: 60_000, absoluteTtlMs: 120_000, reuseGraceMs: 0 };

describe('RedisRefreshTokenStore 명령', () => {
  it('회전은 스크립트를 EVALSHA로 보낸다', async () => {
    const commands: Array<[string, string]> = [];
    const fake = {
      send: async (command: string, args: string[]) => {
        commands.push([command, args[2] ?? '']);
        return ['missing', '', ''];
      },
    };
    const store = new RedisRefreshTokenStore({ redis: fake as never, ...TTL });
    expect(await store.rotate('token')).toBeNull();
    expect(commands).toEqual([['EVALSHA', `refresh:${hashRefreshToken('token')}`]]);
  });

  it('발급은 명령 하나라 중간에 끊겨 일부만 남지 않는다 (T314)', async () => {
    const commands: Array<[string, string[]]> = [];
    const fake = {
      send: async (command: string, args: string[]) => {
        commands.push([command, args.slice(1, 5)]);
        return 1;
      },
    };
    const store = new RedisRefreshTokenStore({ redis: fake as never, ...TTL });
    const { token, sessionId } = await store.issue(USER_ID);
    expect(commands).toEqual([
      ['EVALSHA', ['3', `refresh:${hashRefreshToken(token)}`, `session:${sessionId}`, `user-sessions:${USER_ID}`]],
    ]);
  });

  it('폐기는 토큰으로 세션을 찾은 뒤, 세션의 토큰 목록 읽기와 삭제를 스크립트 하나로 보낸다', async () => {
    const commands: string[] = [];
    const fake = {
      get: async (key: string) => {
        commands.push(`GET ${key}`);
        return JSON.stringify({ userId: USER_ID, sessionId: 's1', absoluteExpiresAt: 1, superseded: false });
      },
      send: async (command: string, args: string[]) => {
        commands.push(`${command} ${args[2] ?? ''}`);
        return 1;
      },
    };
    const store = new RedisRefreshTokenStore({ redis: fake as never, ...TTL });
    await store.revoke('token');
    expect(commands).toEqual([`GET refresh:${hashRefreshToken('token')}`, 'EVALSHA session:s1']);
  });

  it('저장소에 기록이 없는 토큰의 세션은, 목록에 끝난 해시가 섞여 있어도 남은 토큰에서 찾아 끝낸다 (T329)', async () => {
    const { token, sessionId } = newSessionRefreshToken({ userId: USER_ID, now: Date.now(), ...TTL });
    const live = JSON.stringify({ userId: USER_ID, sessionId, absoluteExpiresAt: 1, superseded: false });
    const revoked: string[] = [];
    const fake = {
      get: async (key: string) => (key === 'refresh:live' ? live : null),
      smembers: async (key: string) => (key === `session:${sessionId}` ? ['ended-1', 'live', 'ended-2'] : []),
      send: async (_command: string, args: string[]) => {
        if (args[2] === `refresh:${hashRefreshToken(token)}`) return ['missing', '', ''];
        revoked.push(args[2] ?? '');
        return 1;
      },
    };
    const store = new RedisRefreshTokenStore({ redis: fake as never, ...TTL });
    const reused: unknown[] = [];
    expect(await store.rotate(token, { onReuseDetected: (session) => reused.push(session) })).toBeNull();
    expect(reused).toEqual([{ userId: USER_ID, sessionId }]);
    await store.revoke(token);
    expect(revoked).toEqual([`session:${sessionId}`, `session:${sessionId}`]);
  });

  it('모든 사용자 폐기는 세션 키부터 지운다', async () => {
    const patterns: string[] = [];
    const fake = {
      send: async (command: string, args: string[]) => {
        if (command === 'SCAN') patterns.push(args[2] ?? '');
        return ['0', []];
      },
    };
    const store = new RedisRefreshTokenStore({ redis: fake as never, ...TTL });
    await store.revokeAll();
    expect(patterns).toEqual(['session:*', 'refresh:*', 'user-sessions:*', 'session-child:*']);
  });
});

// 전제(연결·격리)는 testRedis()가 관리한다. 여기선 redisTestUrl로 스킵만 선언한다.
describe.skipIf(!redisTestUrl)('RedisRefreshTokenStore (통합 — Redis 필요)', () => {
  let redis: RedisClient;

  beforeEach(async () => {
    redis = await testRedis(); // 전용 test DB를 FLUSHDB로 비워 테스트 간 격리
  });

  const make = ({
    idleTtlMs,
    absoluteTtlMs,
    reuseGraceMs = 0,
  }: {
    idleTtlMs: number;
    absoluteTtlMs: number;
    reuseGraceMs?: number;
  }) => new RedisRefreshTokenStore({ redis, idleTtlMs, absoluteTtlMs, reuseGraceMs });
  const LONG = { idleTtlMs: 60_000, absoluteTtlMs: 120_000 };
  const sessionsOf = async (userId: string) => (await redis.smembers(`user-sessions:${userId}`)).sort();
  const makeStores = async (options: { idleTtlMs: number; absoluteTtlMs: number; reuseGraceMs?: number }) => ({
    users: null,
    refreshTokens: make(options),
  });

  it('발급 후 회전하면 새 토큰을 주고 옛 토큰을 폐기한다', async () => {
    const store = make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const issued = await store.issue(USER_ID);

    const rotated = await store.rotate(issued.token);
    expect(rotated?.userId).toBe(USER_ID);
    expect(rotated?.token).not.toBe(issued.token);
    expect(await store.rotate(issued.token)).toBeNull(); // 옛 토큰 재사용 불가
  });

  it('findRenewableUserId는 아직 바뀌지 않은 토큰의 사용자만 돌려준다', async () => {
    const store = make(LONG);
    const issued = await store.issue(USER_ID);
    expect(await store.findRenewableUserId(issued.token)).toBe(USER_ID);
    expect(await store.findRenewableUserId('unknown-token')).toBeNull();

    const rotated = await store.rotate(issued.token);
    if (!rotated) throw new Error('회전이 실패했다');
    expect(await store.findRenewableUserId(issued.token)).toBeNull();
    expect(await store.findRenewableUserId(rotated.token)).toBe(USER_ID);

    await store.revoke(rotated.token);
    expect(await store.findRenewableUserId(rotated.token)).toBeNull();
  });

  it('revokeAll은 SCAN 한 번에 오지 않는 수의 세션도 모두 지우고, 다른 기능의 키는 남긴다', async () => {
    const store = make(LONG);
    const userIds = Array.from({ length: 600 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`);
    const sessions = await Promise.all(userIds.flatMap((userId) => [store.issue(userId), store.issue(userId)]));
    const others = ['svs:u1', 'ratelimit:login:ip', 'sse:u1'];
    for (const key of others) await redis.set(key, '1');

    await store.revokeAll();

    for (const pattern of ['refresh:*', 'session:*', 'user-sessions:*']) {
      expect(await redis.send('KEYS', [pattern])).toEqual([]);
    }
    for (const key of others) expect(await redis.get(key)).toBe('1');
    expect(await store.isSessionLive(sessions[0]?.sessionId ?? '')).toBe(false);
    expect(await store.rotate(sessions.at(-1)?.token ?? '')).toBeNull();
  });

  it('revokeAll이 동시에 두 번 돌아도 둘 다 성공하고 세션 키가 남지 않는다', async () => {
    const store = make(LONG);
    const sessions = await Promise.all(Array.from({ length: 1_200 }, (_, i) => store.issue(`user-${i % 300}`)));

    await Promise.all([store.revokeAll(), store.revokeAll()]);

    for (const pattern of ['refresh:*', 'session:*', 'user-sessions:*']) {
      expect(await redis.send('KEYS', [pattern])).toEqual([]);
    }
    expect(await store.isSessionLive(sessions[0]?.sessionId ?? '')).toBe(false);
  });

  it('revoke는 세션 전체를 무효화한다 (로그아웃)', async () => {
    const store = make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const t1 = await store.issue(USER_ID);
    const t2 = await store.rotate(t1.token);
    if (!t2) throw new Error('회전이 실패했다');

    await store.revoke(t2.token);
    expect(await store.rotate(t2.token)).toBeNull();
  });

  it('폐기의 답을 잃어 다시 해도 성공이고, 폐기 앞뒤로 로그인한 다른 세션은 살아 있다 (T307)', async () => {
    const store = make(LONG);
    const old = await store.issue(USER_ID);
    const before = await store.issue(USER_ID);
    const answerLost = {
      get: (key: string) => redis.get(key),
      send: async (command: string, args: string[]) => {
        await redis.send(command, args);
        throw new Error('answer lost');
      },
    };
    const cutOff = new RedisRefreshTokenStore({ redis: answerLost as never, ...TTL });
    await expect(cutOff.revoke(old.token)).rejects.toThrow('answer lost');
    expect(await store.isSessionLive(old.sessionId)).toBe(false);
    const after = await store.issue(USER_ID);

    await store.revoke(old.token);
    for (const other of [before, after]) {
      expect(await store.isSessionLive(other.sessionId)).toBe(true);
      expect(await store.rotate(other.token)).not.toBeNull();
    }
  });

  it('회전된 옛 토큰을 재사용하면 세션 전체가 무효화된다 (재사용 탐지)', async () => {
    const store = make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const t1 = await store.issue(USER_ID);
    const t2 = await store.rotate(t1.token);
    if (!t2) throw new Error('회전이 실패했다');
    expect(t2.sessionId).toBe(t1.sessionId);

    const detected: Array<{ userId: string; sessionId: string }> = [];
    expect(await store.rotate(t1.token, { onReuseDetected: (s) => detected.push(s) })).toBeNull(); // 옛 토큰 재사용 → 탈취 신호
    expect(detected).toEqual([{ userId: USER_ID, sessionId: t1.sessionId }]);
    expect(await store.rotate(t2.token)).toBeNull(); // 활성이던 t2도 함께 죽음
  });

  it('네이티브 TTL이 idle 만료 토큰을 자동 evict한다 (deleteExpired는 no-op)', async () => {
    const store = make({ idleTtlMs: 30, absoluteTtlMs: 120_000 });
    const issued = await store.issue(USER_ID);

    await Bun.sleep(60);
    expect(await store.rotate(issued.token)).toBeNull();
    expect(await store.deleteExpired()).toBe(0);
  });

  it('absolute 하드캡을 넘긴 토큰은 회전되지 않는다', async () => {
    const store = make({ idleTtlMs: 60_000, absoluteTtlMs: -1 });
    const issued = await store.issue(USER_ID);
    expect(await store.rotate(issued.token)).toBeNull();
  });

  it('absolute가 지난 토큰을 회전하면 세션 전체가 폐기된다', async () => {
    const store = make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const t1 = await store.issue(USER_ID);
    const t2 = await store.rotate(t1.token);
    if (!t2) throw new Error('회전이 실패했다');
    const key = `refresh:${hashRefreshToken(t2.token)}`;
    const raw = await redis.get(key);
    if (!raw) throw new Error('회전된 토큰 레코드가 없다');
    await redis.set(key, JSON.stringify({ ...JSON.parse(raw), absoluteExpiresAt: Date.now() - 1 }), 'KEEPTTL');

    expect(await store.rotate(t2.token)).toBeNull();
    expect(await store.isSessionLive(t2.sessionId)).toBe(false);
    expect(await redis.exists(key)).toBe(false);
  });

  it('세션을 폐기하면 그 세션의 토큰 키가 하나도 남지 않는다 (로그아웃, 재사용 탐지)', async () => {
    const store = make(LONG);
    const loggedOut = await store.issue(USER_ID);
    const loggedOutNext = await store.rotate(loggedOut.token);
    await store.revoke(loggedOutNext?.token ?? '');
    expect(await redis.keys('refresh:*')).toEqual([]);

    const reused = await store.issue(USER_ID);
    await store.rotate(reused.token);
    expect(await store.rotate(reused.token)).toBeNull();
    expect(await redis.keys('refresh:*')).toEqual([]);
  });

  it('isSessionLive: 발급 시 live, 폐기하면 dead (즉시 무효화 근거)', async () => {
    const store = make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const issued = await store.issue(USER_ID);

    expect(await store.isSessionLive(issued.sessionId)).toBe(true);
    expect(await store.isSessionLive(crypto.randomUUID())).toBe(false);

    await store.revoke(issued.token);
    expect(await store.isSessionLive(issued.sessionId)).toBe(false);
  });

  it('revokeAllForUser는 사용자 인덱스로 모든 세션을 폐기하고 다른 사용자는 남긴다 (T051 D)', async () => {
    const store = make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const OTHER = '00000000-0000-0000-0000-000000000002';
    const a = await store.issue(USER_ID);
    const b = await store.issue(USER_ID);
    const b2 = await store.rotate(b.token);
    const other = await store.issue(OTHER);

    await store.revokeAllForUser(USER_ID);

    expect(await store.isSessionLive(a.sessionId)).toBe(false);
    expect(await store.isSessionLive(b.sessionId)).toBe(false);
    expect(await store.rotate(b2?.token ?? '')).toBeNull();
    expect(await store.isSessionLive(other.sessionId)).toBe(true);
    expect(await redis.exists(`user-sessions:${USER_ID}`)).toBe(false);
  });

  it('모두 폐기하는 도중에 로그인한 세션은 살아 있고 목록에 남아, 다음에 모두 폐기할 때 함께 끝난다', async () => {
    const store = make(LONG);
    const olds = [await store.issue(USER_ID), await store.issue(USER_ID)];
    const during: Awaited<ReturnType<RedisRefreshTokenStore['issue']>>[] = [];
    const loginBeforeEachRevoke = {
      smembers: (key: string) => redis.smembers(key),
      send: async (command: string, args: string[]) => {
        during.push(await store.issue(USER_ID));
        return redis.send(command, args);
      },
    };

    await new RedisRefreshTokenStore({ redis: loginBeforeEachRevoke as never, ...TTL }).revokeAllForUser(USER_ID);

    for (const { sessionId } of olds) expect(await store.isSessionLive(sessionId)).toBe(false);
    expect(during.length).toBeGreaterThanOrEqual(2);
    for (const { sessionId } of during) expect(await store.isSessionLive(sessionId)).toBe(true);
    expect(await sessionsOf(USER_ID)).toEqual(during.map(({ sessionId }) => sessionId).sort());

    await store.revokeAllForUser(USER_ID);
    for (const { sessionId } of during) expect(await store.isSessionLive(sessionId)).toBe(false);
    expect(await redis.keys('*')).toEqual([]);
  });

  describe('사용자의 세션 목록에는 끝난 세션이 쌓이지 않는다 (T314)', () => {
    const OTHER_USER = '00000000-0000-0000-0000-000000000002';

    async function expireOnRotate(store: RedisRefreshTokenStore, token: string) {
      const key = `refresh:${hashRefreshToken(token)}`;
      const record = JSON.parse((await redis.get(key)) ?? '');
      await redis.set(key, JSON.stringify({ ...record, absoluteExpiresAt: Date.now() - 1 }), 'KEEPTTL');
      await store.rotate(token);
    }

    it.each([
      { name: '로그아웃', end: (store: RedisRefreshTokenStore, token: string) => store.revoke(token) },
      {
        name: '재사용 탐지',
        end: async (store: RedisRefreshTokenStore, token: string) => {
          await store.rotate(token);
          await store.rotate(token);
        },
      },
      { name: '갱신할 때 드러난 절대 만료', end: expireOnRotate },
    ])('끝난 때 바로 빠지고 다른 세션은 남는다: $name', async ({ end }) => {
      const store = make(LONG);
      const kept = await store.issue(USER_ID);
      const others = await store.issue(OTHER_USER);
      const ended = await store.issue(USER_ID);

      await end(store, ended.token);

      expect(await store.isSessionLive(ended.sessionId)).toBe(false);
      expect(await sessionsOf(USER_ID)).toEqual([kept.sessionId]);
      expect(await sessionsOf(OTHER_USER)).toEqual([others.sessionId]);
      expect(await store.isSessionLive(kept.sessionId)).toBe(true);
    });

    it('시간이 지나 저절로 사라진 세션은 다음 로그인 때 빠진다', async () => {
      const kept = await make(LONG).issue(USER_ID);
      const brief = make({ idleTtlMs: 30, absoluteTtlMs: 30 });
      await brief.issue(USER_ID);
      await brief.issue(USER_ID);
      await Bun.sleep(60);

      const latest = await make(LONG).issue(USER_ID);

      expect(await sessionsOf(USER_ID)).toEqual([kept.sessionId, latest.sessionId].sort());
    });

    it('로그인 한 번이 확인하는 세션은 100개까지라 목록이 길어도 비용이 늘지 않고, 쌓인 목록은 로그인마다 줄어 없어진다', async () => {
      const ended = Array.from({ length: 250 }, () => crypto.randomUUID());
      await redis.sadd(`user-sessions:${USER_ID}`, ...ended);
      const store = make(LONG);

      const logins = [await store.issue(USER_ID)];
      expect(await redis.scard(`user-sessions:${USER_ID}`)).toBe(151);

      logins.push(await store.issue(USER_ID), await store.issue(USER_ID));
      expect(await sessionsOf(USER_ID)).toEqual(logins.map(({ sessionId }) => sessionId).sort());
    });

    it('살아 있는 세션이 100개를 넘어도 그 사이에 섞인 끝난 세션은 로그인을 거듭하면 모두 빠진다', async () => {
      const store = make(LONG);
      const live = await Promise.all(Array.from({ length: 150 }, () => store.issue(USER_ID)));
      const ended = Array.from({ length: 50 }, () => crypto.randomUUID());
      await redis.sadd(`user-sessions:${USER_ID}`, ...ended);

      for (let login = 0; login < 40; login += 1) live.push(await store.issue(USER_ID));

      expect(await sessionsOf(USER_ID)).toEqual(live.map(({ sessionId }) => sessionId).sort());
    });

    it('모두 폐기하면 이미 사라진 세션도 목록에서 빠져 남는 키가 없다', async () => {
      const store = make(LONG);
      await store.issue(USER_ID);
      await redis.sadd(`user-sessions:${USER_ID}`, crypto.randomUUID(), crypto.randomUUID());

      await store.revokeAllForUser(USER_ID);

      expect(await redis.keys('*')).toEqual([]);
    });
  });

  it('발급의 답을 잃어 클라이언트가 모르는 세션도 목록에 있어, 모두 폐기할 때 함께 끝난다 (T314)', async () => {
    const answerLost = {
      send: async (command: string, args: string[]) => {
        await redis.send(command, args);
        throw new Error('answer lost');
      },
    };
    const cutOff = new RedisRefreshTokenStore({ redis: answerLost as never, ...TTL });
    await expect(cutOff.issue(USER_ID)).rejects.toThrow('answer lost');
    const [unknown = ''] = await sessionsOf(USER_ID);
    expect(await make(LONG).isSessionLive(unknown)).toBe(true);

    await make(LONG).revokeAllForUser(USER_ID);
    expect(await redis.keys('*')).toEqual([]);
  });

  it('목록에 없던 살아 있는 세션은 갱신하면 목록에 들어온다', async () => {
    const store = make(LONG);
    const issued = await store.issue(USER_ID);
    await redis.del(`user-sessions:${USER_ID}`);
    await store.rotate(issued.token);
    expect(await sessionsOf(USER_ID)).toEqual([issued.sessionId]);
  });

  it('발급과 갱신이 쓰는 키에는 모두 만료가 있고, 목록의 만료는 가장 긴 세션보다 짧아지지 않는다 (T314)', async () => {
    const issued = await make(LONG).issue(USER_ID);
    await make(LONG).rotate(issued.token);
    const brief = await make({ idleTtlMs: 5_000, absoluteTtlMs: 2_000 }).issue(USER_ID);

    const keys = await redis.keys('*');
    expect(keys).toHaveLength(6);
    for (const key of keys) expect(await redis.pttl(key)).toBeGreaterThan(0);
    expect(await redis.pttl(`refresh:${hashRefreshToken(brief.token)}`)).toBeLessThanOrEqual(2_000);
    expect(await redis.pttl(`session:${brief.sessionId}`)).toBeLessThanOrEqual(2_000);
    expect(await redis.pttl(`session:${issued.sessionId}`)).toBeGreaterThan(50_000);
    expect(await redis.pttl(`user-sessions:${USER_ID}`)).toBeGreaterThan(50_000);
  });

  it('짧은 세션 뒤에 긴 세션이 생기면 목록의 만료도 긴 쪽으로 늘어난다 (T314)', async () => {
    await make({ idleTtlMs: 5_000, absoluteTtlMs: 5_000 }).issue(USER_ID);
    expect(await redis.pttl(`user-sessions:${USER_ID}`)).toBeLessThanOrEqual(5_000);

    await make(LONG).issue(USER_ID);
    expect(await redis.pttl(`user-sessions:${USER_ID}`)).toBeGreaterThan(50_000);
  });

  describe('세션은 마지막 토큰과 함께 끝나고, 끝난 토큰을 붙잡지 않는다 (T319)', () => {
    const hashesOf = async (sessionId: string) => (await redis.smembers(`session:${sessionId}`)).sort();
    const endedHashes = (count: number) => Array.from({ length: count }, () => hashRefreshToken(crypto.randomUUID()));
    async function rotated(store: RedisRefreshTokenStore, token: string) {
      const next = await store.rotate(token);
      if (!next) throw new Error('회전이 실패했다');
      return next;
    }

    it('세션의 만료는 언제나 마지막에 준 토큰의 만료다. 옛 배포가 절대 만료로 써 둔 세션도 갱신하면 맞춰진다', async () => {
      const store = make(LONG);
      const issued = await store.issue(USER_ID);
      expect(await redis.pttl(`session:${issued.sessionId}`)).toBeLessThanOrEqual(LONG.idleTtlMs);

      await redis.pexpire(`session:${issued.sessionId}`, LONG.absoluteTtlMs);
      const { sessionId } = await rotated(store, issued.token);
      const left = await redis.pttl(`session:${sessionId}`);
      expect(left).toBeGreaterThan(50_000);
      expect(left).toBeLessThanOrEqual(LONG.idleTtlMs);
    });

    it('갱신하지 않은 세션은 토큰이 끝날 때 함께 끝나 다음 로그인 때 목록에서도 빠지고, 갱신한 세션은 이어진다', async () => {
      const store = make(LONG);
      const brief = make({ idleTtlMs: 500, absoluteTtlMs: 60_000 });
      const [left, used] = [await brief.issue(USER_ID), await brief.issue(USER_ID)];
      await rotated(store, used.token);
      await Bun.sleep(550);

      expect(await store.isSessionLive(left.sessionId)).toBe(false);
      expect(await store.isSessionLive(used.sessionId)).toBe(true);
      const latest = await store.issue(USER_ID);
      expect(await sessionsOf(USER_ID)).toEqual([used.sessionId, latest.sessionId].sort());
    });

    it('갱신 한 번이 확인하는 해시는 100개까지고, 쌓인 끝난 토큰은 갱신마다 줄어 없어진다', async () => {
      const store = make(LONG);
      const first = await store.issue(USER_ID);
      await redis.sadd(`session:${first.sessionId}`, ...endedHashes(250));
      const live = [first, await rotated(store, first.token)];
      expect([152, 153]).toContain((await hashesOf(first.sessionId)).length);

      for (let i = 0; i < 4; i += 1) live.push(await rotated(store, live.at(-1)?.token ?? ''));
      expect(await hashesOf(first.sessionId)).toEqual(live.map(({ token }) => hashRefreshToken(token)).sort());
    });

    it('회전된 토큰도 만료되기 전에는 남아, 다시 오면 세션의 모든 토큰이 폐기된다', async () => {
      const store = make(LONG);
      const stolen = await store.issue(USER_ID);
      await redis.sadd(`session:${stolen.sessionId}`, ...endedHashes(50));
      let current = stolen;
      for (let i = 0; i < 3; i += 1) current = await rotated(store, current.token);

      const reused: unknown[] = [];
      expect(await store.rotate(stolen.token, { onReuseDetected: (session) => reused.push(session) })).toBeNull();
      expect(reused).toEqual([{ userId: USER_ID, sessionId: stolen.sessionId }]);
      expect(await redis.keys('*')).toEqual([]);
    });
  });

  describeRefreshKeyContract({ makeStore: async (options) => ({ store: make(options), userId: USER_ID }) });
  describeChildSessionContract({ makeStore: async (options) => ({ store: make(options), userId: USER_ID }) });

  describe('딸린 웹 세션의 키 (T416)', () => {
    async function setupLinked() {
      const store = make(LONG);
      const app = await store.issue(USER_ID);
      const web = await store.issueChild(app.sessionId);
      if (!web) throw new Error('웹 세션을 만들지 못했다');
      return { store, app, web };
    }

    it('만들고 회전한 뒤 쓰인 키에는 모두 만료가 있고, 앱 세션에서 웹 세션을 찾는 키는 절대 만료까지 남는다', async () => {
      const { store, app, web } = await setupLinked();
      await store.rotate(web.token);
      await store.rotate(app.token);
      const keys = await redis.keys('*');
      expect(keys).toHaveLength(8);
      for (const key of keys) expect(await redis.pttl(key)).toBeGreaterThan(0);
      expect(await redis.get(`session-child:${app.sessionId}`)).toBe(web.sessionId);
      const left = await redis.pttl(`session-child:${app.sessionId}`);
      expect(left).toBeGreaterThan(110_000);
      expect(left).toBeLessThanOrEqual(LONG.absoluteTtlMs);
    });

    it('앱 세션의 값에는 parentSessionId 칸이 없고, 웹 세션의 값에는 회전해도 있다', async () => {
      const { store, app, web } = await setupLinked();
      const nextApp = await store.rotate(app.token);
      const nextWeb = await store.rotate(web.token);
      const storedValueOf = async (token = '') => JSON.parse((await redis.get(`refresh:${hashRefreshToken(token)}`)) ?? '');
      for (const token of [app.token, nextApp?.token]) expect(await storedValueOf(token)).not.toHaveProperty('parentSessionId');
      for (const token of [web.token, nextWeb?.token]) {
        expect(await storedValueOf(token)).toMatchObject({ parentSessionId: app.sessionId });
      }
    });

    it.each([
      ['앱 세션의 로그아웃', async ({ store, app }: Awaited<ReturnType<typeof setupLinked>>) => store.revoke(app.token)],
      ['웹 세션의 로그아웃', async ({ store, web }: Awaited<ReturnType<typeof setupLinked>>) => store.revoke(web.token)],
      ['그 사용자의 전체 폐기', async ({ store }: Awaited<ReturnType<typeof setupLinked>>) => store.revokeAllForUser(USER_ID)],
      ['모든 사용자의 폐기', async ({ store }: Awaited<ReturnType<typeof setupLinked>>) => store.revokeAll()],
    ])('둘이 함께 끝나면 남는 키가 없다: %s', async (_name, end) => {
      const linked = await setupLinked();
      await linked.store.rotate(linked.web.token);
      await end(linked);
      expect(await redis.keys('*')).toEqual([]);
    });

    it('앱 세션을 읽은 뒤 쓰기 전에 그 세션이 끝나면 웹 세션을 만들지 않는다', async () => {
      const store = make(LONG);
      const app = await store.issue(USER_ID);
      const endedBeforeWrite = {
        smembers: (key: string) => redis.smembers(key),
        get: (key: string) => redis.get(key),
        send: async (command: string, args: string[]) => {
          await store.revoke(app.token);
          return redis.send(command, args);
        },
      };
      const late = new RedisRefreshTokenStore({ redis: endedBeforeWrite as never, ...TTL });
      expect(await late.issueChild(app.sessionId)).toBeNull();
      expect(await redis.keys('*')).toEqual([]);
    });
  });

  describeOldFormatContract({
    makeStore: async () => ({
      store: make(LONG),
      userId: USER_ID,
      replaceTokenHash: async ({ from, to }) => {
        const [sessionKey = ''] = await redis.keys('session:*');
        await redis.send('RENAME', [`refresh:${from}`, `refresh:${to}`]);
        await redis.srem(sessionKey, from);
        await redis.sadd(sessionKey, to);
      },
    }),
  });

  it('세션 키가 없으면 같은 갱신 키로 다시 와도 새 토큰을 주지 않는다', async () => {
    const store = make(LONG);
    const old = await store.issue(USER_ID);
    await store.rotate(old.token, { refreshKey: 'k'.repeat(43) });
    await redis.del(`session:${old.sessionId}`);
    expect(await store.rotate(old.token, { refreshKey: 'k'.repeat(43) })).toBeNull();
  });

  it.each([0, 60_000])('세션 키가 없으면 지난 토큰은 거절만 하고 알리지 않는다: 유예 %dms (T329)', async (reuseGraceMs) => {
    const store = make({ ...LONG, reuseGraceMs });
    const old = await store.issue(USER_ID);
    await store.rotate(old.token);
    await redis.del(`session:${old.sessionId}`);
    const reused: unknown[] = [];
    expect(await store.rotate(old.token, { onReuseDetected: (session) => reused.push(session) })).toBeNull();
    expect(reused).toEqual([]);
  });

  it('저장소에는 새 토큰과 갱신 키의 원문이 없다', async () => {
    const store = make(LONG);
    const refreshKey = 'k'.repeat(43);
    const old = await store.issue(USER_ID);
    const next = await store.rotate(old.token, { refreshKey });
    if (!next) throw new Error('갱신이 거절됐다');
    const keys = await redis.keys('*');
    const values = await Promise.all(keys.filter((key) => key.startsWith('refresh:')).map((key) => redis.get(key)));
    const stored = JSON.stringify([keys, values]);
    expect(stored).toContain('successor');
    const tokenParts = [old.token, next.token].flatMap((token) => token.split('.'));
    for (const secret of [refreshKey, ...tokenParts]) expect(stored).not.toContain(secret);
  });

  describe('동시 회전 (T063)', () => {
    it('같은 토큰을 동시에 두 번 회전하면 하나만 성공하고 세션은 살아 있다(유예 안)', async () => {
      const { refreshTokens } = await makeStores({ ...LONG, reuseGraceMs: 20_000 });
      const user = await Promise.resolve({ id: USER_ID });
      const t1 = await refreshTokens.issue(user.id);
      const detected: unknown[] = [];
      const results = await Promise.allSettled([
        refreshTokens.rotate(t1.token, { onReuseDetected: (s) => detected.push(s) }),
        refreshTokens.rotate(t1.token, { onReuseDetected: (s) => detected.push(s) }),
      ]);
      const winners = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      const refusals = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
      expect(winners).toHaveLength(1);
      expect(refusals).toMatchObject([{ code: DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED }]);
      expect(detected).toEqual([]);
      expect(await refreshTokens.isSessionLive(t1.sessionId)).toBe(true);
      // 이긴 쪽의 새 토큰은 계속 회전된다
      expect(await refreshTokens.rotate(winners[0]?.token ?? '')).not.toBeNull();
    });

    it('유예가 지난 재사용은 세션을 폐기한다', async () => {
      const { refreshTokens } = await makeStores({ ...LONG, reuseGraceMs: 50 });
      const user = await Promise.resolve({ id: USER_ID });
      const t1 = await refreshTokens.issue(user.id);
      expect(await refreshTokens.rotate(t1.token)).not.toBeNull();
      await Bun.sleep(80);
      expect(await refreshTokens.rotate(t1.token)).toBeNull();
      expect(await refreshTokens.isSessionLive(t1.sessionId)).toBe(false);
    });

    it('회전된 옛 토큰으로 폐기해도 회전이 만든 새 토큰까지 폐기된다', async () => {
      const store = make(LONG);
      const t1 = await store.issue(USER_ID);
      const rotated = await store.rotate(t1.token);

      await store.revoke(t1.token);

      expect(rotated).not.toBeNull();
      expect(await store.isSessionLive(t1.sessionId)).toBe(false);
      expect(await store.rotate(rotated?.token ?? '')).toBeNull();
    });

    it('세션 키가 없으면 그 세션에 남은 토큰으로 회전해도 세션이 되살아나지 않는다', async () => {
      const store = make(LONG);
      const t1 = await store.issue(USER_ID);
      await redis.del(`session:${t1.sessionId}`);

      expect(await store.rotate(t1.token)).toBeNull();
      expect(await store.isSessionLive(t1.sessionId)).toBe(false);
    });
  });
});
