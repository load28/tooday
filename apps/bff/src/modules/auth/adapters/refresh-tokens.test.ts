import { describe, expect, it, setSystemTime } from 'bun:test';
import { describeChildSessionContract } from '#bff/modules/auth/adapters/child-session-contract';
import { describeRefreshKeyContract } from '#bff/modules/auth/adapters/refresh-key-contract';
import { IMPLEMENTATIONS, INPUT, LONG } from '#bff/modules/auth/adapters/stores.fixture';
import { DOMAIN_ERROR_CODES } from '#bff/platform/errors';

describe.each(IMPLEMENTATIONS)('스토어 포트 계약 — $name', ({ make }) => {
  it('리프레시를 발급하고, 회전은 새 토큰을 주며 옛 토큰을 폐기한다', async () => {
    const { users, refreshTokens } = await make(LONG);
    const user = await users.create(INPUT);

    const issued = await refreshTokens.issue(user.id);
    expect(issued.userId).toBe(user.id);

    const rotated = await refreshTokens.rotate(issued.token);
    expect(rotated?.userId).toBe(user.id);
    expect(rotated?.token).not.toBe(issued.token);
    // 옛 토큰은 회전으로 폐기 → 재사용 불가
    expect(await refreshTokens.rotate(issued.token)).toBeNull();
  });

  it('회전은 같은 세션(sid)을 유지한다', async () => {
    const { users, refreshTokens } = await make(LONG);
    const user = await users.create(INPUT);
    const issued = await refreshTokens.issue(user.id);
    const rotated = await refreshTokens.rotate(issued.token);
    expect(rotated?.sessionId).toBe(issued.sessionId);
  });

  it('회전된 옛 토큰을 재사용하면 세션 전체가 무효화된다 (재사용 탐지)', async () => {
    const { users, refreshTokens } = await make(LONG);
    const user = await users.create(INPUT);
    const t1 = await refreshTokens.issue(user.id);
    const t2 = await refreshTokens.rotate(t1.token); // t1 supersede, t2 활성
    if (!t2) throw new Error('회전이 실패했다');

    // 옛 토큰(t1) 재제시 = 탈취 신호 → 세션 전체 무효화 + onReuseDetected 알림(T051 보안 이벤트)
    const detected: Array<{ userId: string; sessionId: string }> = [];
    expect(await refreshTokens.rotate(t1.token, { onReuseDetected: (s) => detected.push(s) })).toBeNull();
    expect(detected).toEqual([{ userId: user.id, sessionId: t1.sessionId }]);
    // 활성이던 t2도 함께 죽는다
    expect(await refreshTokens.rotate(t2.token)).toBeNull();
  });

  it('revoke는 토큰이 속한 세션 전체를 무효화한다 (로그아웃)', async () => {
    const { users, refreshTokens } = await make(LONG);
    const user = await users.create(INPUT);
    const t1 = await refreshTokens.issue(user.id);
    const t2 = await refreshTokens.rotate(t1.token);
    if (!t2) throw new Error('회전이 실패했다');

    // 현재 토큰으로 로그아웃하면 옛(t1)·현재(t2) 토큰 모두 폐기된다
    await refreshTokens.revoke(t2.token);
    expect(await refreshTokens.rotate(t2.token)).toBeNull();
  });

  it('폐기를 다시 해도 성공이고, 폐기 앞뒤로 로그인한 다른 세션은 살아 있다 (T307)', async () => {
    const { users, refreshTokens } = await make(LONG);
    const user = await users.create(INPUT);
    const old = await refreshTokens.issue(user.id);
    const before = await refreshTokens.issue(user.id);
    await refreshTokens.revoke(old.token);
    const after = await refreshTokens.issue(user.id);

    await refreshTokens.revoke(old.token);
    expect(await refreshTokens.isSessionLive(old.sessionId)).toBe(false);
    for (const other of [before, after]) {
      expect(await refreshTokens.isSessionLive(other.sessionId)).toBe(true);
      expect(await refreshTokens.rotate(other.token)).not.toBeNull();
    }
  });

  it('findRenewableUserId는 아직 바뀌지 않은 토큰의 사용자만 돌려준다', async () => {
    const { users, refreshTokens } = await make(LONG);
    const user = await users.create(INPUT);
    const issued = await refreshTokens.issue(user.id);
    expect(await refreshTokens.findRenewableUserId(issued.token)).toBe(user.id);
    expect(await refreshTokens.findRenewableUserId('unknown-token')).toBeNull();

    const rotated = await refreshTokens.rotate(issued.token);
    if (!rotated) throw new Error('회전이 실패했다');
    expect(await refreshTokens.findRenewableUserId(issued.token)).toBeNull();
    expect(await refreshTokens.findRenewableUserId(rotated.token)).toBe(user.id);

    await refreshTokens.revoke(rotated.token);
    expect(await refreshTokens.findRenewableUserId(rotated.token)).toBeNull();
  });

  it('모르는 토큰은 회전하면 null이고, 폐기해도 다른 세션을 건드리지 않는다', async () => {
    const { users, refreshTokens } = await make(LONG);
    const user = await users.create(INPUT);
    const issued = await refreshTokens.issue(user.id);

    expect(await refreshTokens.rotate('unknown-token')).toBeNull();
    await refreshTokens.revoke('unknown-token');
    expect(await refreshTokens.isSessionLive(issued.sessionId)).toBe(true);
  });

  it('isSessionLive: 발급 시 live, 폐기하면 dead (즉시 무효화 근거)', async () => {
    const { users, refreshTokens } = await make(LONG);
    const user = await users.create(INPUT);
    const issued = await refreshTokens.issue(user.id);

    expect(await refreshTokens.isSessionLive(issued.sessionId)).toBe(true);
    expect(await refreshTokens.isSessionLive(crypto.randomUUID())).toBe(false);

    await refreshTokens.revoke(issued.token);
    expect(await refreshTokens.isSessionLive(issued.sessionId)).toBe(false);
  });

  it('isSessionLive: 회전해도 같은 세션이 계속 live', async () => {
    const { users, refreshTokens } = await make(LONG);
    const user = await users.create(INPUT);
    const issued = await refreshTokens.issue(user.id);
    const rotated = await refreshTokens.rotate(issued.token);
    if (!rotated) throw new Error('회전이 실패했다');

    expect(await refreshTokens.isSessionLive(rotated.sessionId)).toBe(true);
  });

  it('isSessionLive: absolute 만료 세션은 dead', async () => {
    const { users, refreshTokens } = await make({ idleTtlMs: 60_000, absoluteTtlMs: -1 });
    const user = await users.create(INPUT);
    const issued = await refreshTokens.issue(user.id);
    expect(await refreshTokens.isSessionLive(issued.sessionId)).toBe(false);
  });

  it('isSessionLive: 마지막에 준 토큰이 idle로 만료되면 dead, 그 전에 갱신했으면 live (T319)', async () => {
    const { users, refreshTokens } = await make(LONG);
    const user = await users.create(INPUT);
    const start = Date.now();
    const at = (ms: number) => setSystemTime(new Date(start + ms));
    try {
      at(0);
      const [left, used] = [await refreshTokens.issue(user.id), await refreshTokens.issue(user.id)];
      at(50_000);
      await refreshTokens.rotate(used.token);
      at(LONG.idleTtlMs - 1);
      expect(await refreshTokens.isSessionLive(left.sessionId)).toBe(true);
      at(LONG.idleTtlMs);
      expect(await refreshTokens.isSessionLive(left.sessionId)).toBe(false);
      at(110_000 - 1);
      expect(await refreshTokens.isSessionLive(used.sessionId)).toBe(true);
      at(110_000);
      expect(await refreshTokens.isSessionLive(used.sessionId)).toBe(false);
    } finally {
      setSystemTime();
    }
  });

  it('isSessionLive: 시계가 뒤로 맞춰져 마지막 토큰이 앞 토큰보다 먼저 만료돼도 마지막 토큰을 따른다 (T319)', async () => {
    const { users, refreshTokens } = await make(LONG);
    const user = await users.create(INPUT);
    const start = Date.now();
    const at = (ms: number) => setSystemTime(new Date(start + ms));
    try {
      at(0);
      const issued = await refreshTokens.issue(user.id);
      at(-30_000);
      await refreshTokens.rotate(issued.token);
      at(LONG.idleTtlMs - 30_000 - 1);
      expect(await refreshTokens.isSessionLive(issued.sessionId)).toBe(true);
      at(LONG.idleTtlMs - 30_000);
      expect(await refreshTokens.isSessionLive(issued.sessionId)).toBe(false);
    } finally {
      setSystemTime();
    }
  });

  it('발급한 토큰은 발급 시각부터 idle·absolute 만료를 센다', async () => {
    const { users, refreshTokens } = await make(LONG);
    const user = await users.create(INPUT);
    const before = Date.now();
    const issued = await refreshTokens.issue(user.id);
    const after = Date.now();

    expect(issued.userId).toBe(user.id);
    expect(issued.sessionCreatedAt).toBeGreaterThanOrEqual(before);
    expect(issued.sessionCreatedAt).toBeLessThanOrEqual(after);
    expect(issued.expiresAt).toBe(issued.sessionCreatedAt + LONG.idleTtlMs);
    expect(issued.absoluteExpiresAt).toBe(issued.sessionCreatedAt + LONG.absoluteTtlMs);
  });

  it('회전은 idle을 슬라이딩하되 absolute 하드캡을 넘지 않는다', async () => {
    const { users, refreshTokens } = await make({ idleTtlMs: 60_000, absoluteTtlMs: 30_000 });
    const user = await users.create(INPUT);
    const issued = await refreshTokens.issue(user.id);

    const rotated = await refreshTokens.rotate(issued.token);
    // idle(60s)이 아니라 absolute 상한(≈issue+30s)에 캡된다
    expect(rotated?.expiresAt).toBe(issued.absoluteExpiresAt);
    expect(rotated?.absoluteExpiresAt).toBe(issued.absoluteExpiresAt);
  });

  it('회전은 absolute 상한 안이면 idle 만료를 회전 시각부터 다시 센다', async () => {
    const { users, refreshTokens } = await make(LONG);
    const user = await users.create(INPUT);
    const issued = await refreshTokens.issue(user.id);
    await Bun.sleep(5);
    const before = Date.now();
    const rotated = await refreshTokens.rotate(issued.token);
    const after = Date.now();

    expect(rotated?.expiresAt).toBeGreaterThanOrEqual(before + LONG.idleTtlMs);
    expect(rotated?.expiresAt).toBeLessThanOrEqual(after + LONG.idleTtlMs);
    expect(rotated?.absoluteExpiresAt).toBe(issued.absoluteExpiresAt);
    expect(rotated?.sessionCreatedAt).toBe(issued.sessionCreatedAt);
  });

  it('idle 만료 토큰은 회전되지 않고, deleteExpired가 청소한다', async () => {
    const { users, refreshTokens } = await make({ idleTtlMs: -1, absoluteTtlMs: 120_000 });
    const user = await users.create(INPUT);

    await refreshTokens.issue(user.id);
    const expired = await refreshTokens.issue(user.id);
    expect(await refreshTokens.rotate(expired.token)).toBeNull();

    expect(await refreshTokens.deleteExpired(10)).toBe(2);
    expect(await refreshTokens.deleteExpired(10)).toBe(0);
  });

  it('deleteExpired는 idle이 남아도 absolute가 지난 토큰을 청소한다', async () => {
    const { users, refreshTokens } = await make({ idleTtlMs: 60_000, absoluteTtlMs: -1 });
    const user = await users.create(INPUT);
    await refreshTokens.issue(user.id);

    expect(await refreshTokens.deleteExpired(10)).toBe(1);
    expect(await refreshTokens.deleteExpired(10)).toBe(0);
  });

  it('deleteExpired는 limit개까지만 지우고, 남은 만료 토큰은 다음 호출이 지운다', async () => {
    const { users, refreshTokens } = await make({ idleTtlMs: -1, absoluteTtlMs: 120_000 });
    const user = await users.create(INPUT);
    await refreshTokens.issue(user.id);
    await refreshTokens.issue(user.id);
    await refreshTokens.issue(user.id);

    expect(await refreshTokens.deleteExpired(2)).toBe(2);
    expect(await refreshTokens.deleteExpired(2)).toBe(1);
    expect(await refreshTokens.deleteExpired(2)).toBe(0);
  });

  it('absolute 만료 토큰은 회전되지 않는다', async () => {
    const { users, refreshTokens } = await make({ idleTtlMs: 60_000, absoluteTtlMs: -1 });
    const user = await users.create(INPUT);
    const issued = await refreshTokens.issue(user.id);

    expect(await refreshTokens.rotate(issued.token)).toBeNull();
  });

  describe('동시 회전 (T063)', () => {
    it('같은 토큰을 동시에 두 번 회전하면 하나만 성공하고 세션은 살아 있다(유예 안)', async () => {
      const { users, refreshTokens } = await make({ ...LONG, reuseGraceMs: 20_000 });
      const user = await users.create(INPUT);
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
      const { users, refreshTokens } = await make({ ...LONG, reuseGraceMs: 50 });
      const user = await users.create(INPUT);
      const t1 = await refreshTokens.issue(user.id);
      expect(await refreshTokens.rotate(t1.token)).not.toBeNull();
      await Bun.sleep(80);
      expect(await refreshTokens.rotate(t1.token)).toBeNull();
      expect(await refreshTokens.isSessionLive(t1.sessionId)).toBe(false);
    });

    it('회전된 옛 토큰으로 폐기해도 회전이 만든 새 토큰까지 폐기된다', async () => {
      const { users, refreshTokens } = await make(LONG);
      const user = await users.create(INPUT);
      const t1 = await refreshTokens.issue(user.id);
      const rotated = await refreshTokens.rotate(t1.token);

      await refreshTokens.revoke(t1.token);

      expect(rotated).not.toBeNull();
      expect(await refreshTokens.isSessionLive(t1.sessionId)).toBe(false);
      expect(await refreshTokens.rotate(rotated?.token ?? '')).toBeNull();
    });
  });

  describeRefreshKeyContract({
    makeStore: async (options) => {
      const { users, refreshTokens } = await make(options);
      return { store: refreshTokens, userId: (await users.create(INPUT)).id };
    },
  });
  describeChildSessionContract({
    makeStore: async (options) => {
      const { users, refreshTokens } = await make(options);
      return { store: refreshTokens, userId: (await users.create(INPUT)).id };
    },
  });

  describe('계정 보호 (T051 D)', () => {
    it('revokeAllForUser는 그 사용자의 모든 세션을 폐기하고 다른 사용자는 건드리지 않는다', async () => {
      const { users, refreshTokens } = await make(LONG);
      const me = await users.create(INPUT);
      const other = await users.create({ ...INPUT, email: 'other@tooday.app' });
      const deviceA = await refreshTokens.issue(me.id);
      const deviceB = await refreshTokens.issue(me.id);
      const rotatedB = await refreshTokens.rotate(deviceB.token);
      const others = await refreshTokens.issue(other.id);

      await refreshTokens.revokeAllForUser(me.id);

      expect(await refreshTokens.isSessionLive(deviceA.sessionId)).toBe(false);
      expect(await refreshTokens.isSessionLive(deviceB.sessionId)).toBe(false);
      expect(await refreshTokens.rotate(deviceA.token)).toBeNull();
      expect(await refreshTokens.rotate(rotatedB?.token ?? '')).toBeNull();
      expect(await refreshTokens.isSessionLive(others.sessionId)).toBe(true);
      // 폐기 후 새 로그인은 정상 발급
      const fresh = await refreshTokens.issue(me.id);
      expect(await refreshTokens.isSessionLive(fresh.sessionId)).toBe(true);
    });

    it('revokeAll은 모든 사용자의 모든 세션을 폐기하고, 그 뒤 로그인한 세션은 살아 있다', async () => {
      const { users, refreshTokens } = await make(LONG);
      const me = await users.create(INPUT);
      const other = await users.create({ ...INPUT, email: 'other@tooday.app' });
      const mine = await refreshTokens.issue(me.id);
      const rotated = await refreshTokens.rotate((await refreshTokens.issue(me.id)).token);
      const others = await refreshTokens.issue(other.id);

      await refreshTokens.revokeAll();

      for (const session of [mine, others]) {
        expect(await refreshTokens.isSessionLive(session.sessionId)).toBe(false);
        expect(await refreshTokens.rotate(session.token)).toBeNull();
      }
      expect(await refreshTokens.isSessionLive(rotated?.sessionId ?? '')).toBe(false);
      expect(await refreshTokens.rotate(rotated?.token ?? '')).toBeNull();
      const fresh = await refreshTokens.issue(other.id);
      expect(await refreshTokens.isSessionLive(fresh.sessionId)).toBe(true);
      expect(await refreshTokens.rotate(fresh.token)).not.toBeNull();
    });

    it('revokeAll이 동시에 두 번 돌아도 둘 다 성공하고 모든 세션이 끝난다', async () => {
      const { users, refreshTokens } = await make(LONG);
      const me = await users.create(INPUT);
      const sessions = [await refreshTokens.issue(me.id), await refreshTokens.issue(me.id)];

      await Promise.all([refreshTokens.revokeAll(), refreshTokens.revokeAll()]);

      for (const session of sessions) {
        expect(await refreshTokens.isSessionLive(session.sessionId)).toBe(false);
        expect(await refreshTokens.rotate(session.token)).toBeNull();
      }
    });
  });
});
