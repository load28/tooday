import { beforeEach, describe, expect, it } from 'bun:test';
import { RedisRefreshTokenStore } from '@bff/modules/auth/adapters/redis';
import { redisTestUrl, testRedis } from '@bff/platform/redis/testing';
import type { RedisClient } from 'bun';

const USER_ID = '00000000-0000-0000-0000-000000000001';

// 전제(연결·격리)는 testRedis()가 관리한다. 여기선 redisTestUrl로 스킵만 선언한다.
describe.skipIf(!redisTestUrl)('RedisRefreshTokenStore (통합 — Redis 필요)', () => {
  let redis: RedisClient;

  beforeEach(async () => {
    redis = await testRedis(); // 전용 test DB를 FLUSHDB로 비워 테스트 간 격리
  });

  const make = ({ idleTtlMs, absoluteTtlMs }: { idleTtlMs: number; absoluteTtlMs: number }) =>
    new RedisRefreshTokenStore({ redis, idleTtlMs, absoluteTtlMs });

  it('발급 후 회전하면 새 토큰을 주고 옛 토큰을 폐기한다', async () => {
    const store = make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const issued = await store.issue(USER_ID);

    const rotated = await store.rotate(issued.token);
    expect(rotated?.userId).toBe(USER_ID);
    expect(rotated?.token).not.toBe(issued.token);
    expect(await store.rotate(issued.token)).toBeNull(); // 옛 토큰 재사용 불가
  });

  it('revoke는 세션 전체를 무효화한다 (로그아웃)', async () => {
    const store = make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const t1 = await store.issue(USER_ID);
    const t2 = await store.rotate(t1.token);
    if (!t2) throw new Error('회전이 실패했다');

    await store.revoke(t2.token);
    expect(await store.rotate(t2.token)).toBeNull();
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

  it('읽기와 제거 사이에 발급된 세션은 인덱스에 남아 다음 logoutAll로 폐기된다', async () => {
    const a = await make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 }).issue(USER_ID);
    let concurrent: Awaited<ReturnType<RedisRefreshTokenStore['issue']>> | undefined;
    const store = new RedisRefreshTokenStore({
      redis,
      idleTtlMs: 60_000,
      absoluteTtlMs: 120_000,
      onAfterReadUserSessions: async () => {
        concurrent = await new RedisRefreshTokenStore({ redis, idleTtlMs: 60_000, absoluteTtlMs: 120_000 }).issue(USER_ID);
      },
    });

    await store.revokeAllForUser(USER_ID);

    expect(await store.isSessionLive(a.sessionId)).toBe(false);
    if (!concurrent) throw new Error('경합 세션이 발급되지 않았다');
    expect(await store.isSessionLive(concurrent.sessionId)).toBe(true);
    const remaining = await redis.smembers(`user-sessions:${USER_ID}`);
    expect(remaining.includes(concurrent.sessionId)).toBe(true);

    // 다음 logoutAll(훅 없는 일반 경로)이 인덱스에 남은 세션을 폐기한다 (DEL이었다면 고아가 되어 놓친다)
    await make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 }).revokeAllForUser(USER_ID);
    expect(await store.isSessionLive(concurrent.sessionId)).toBe(false);
    expect(await store.rotate(concurrent.token)).toBeNull();
  });
});
