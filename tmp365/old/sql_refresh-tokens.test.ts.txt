import { describe, expect, it } from 'bun:test';
import { describeOldFormatContract } from '#bff/modules/auth/adapters/refresh-key-contract';
import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import type { RefreshToken } from '#bff/modules/auth/ports';
import { testDatabase, waitForLockWaiters } from '#bff/platform/db/testing';

const LONG = { idleTtlMs: 60_000, absoluteTtlMs: 120_000, reuseGraceMs: 0 };

describe('SqlRefreshTokenStore — 옛 형식', () => {
  describeOldFormatContract({
    makeStore: async () => {
      const db = await testDatabase();
      const user = await new SqlUserStore(db).create({
        email: 'old-format@tooday.app',
        password: 'password123',
        name: '옛 형식',
        requestId: null,
      });
      return {
        store: new SqlRefreshTokenStore({ db, ...LONG }),
        userId: user.id,
        replaceTokenHash: async ({ from, to }) => {
          await db.updateTable('refresh_tokens').set({ token_hash: to }).where('token_hash', '=', from).execute();
        },
      };
    },
  });
});

describe('SqlRefreshTokenStore — 사용자 전체 폐기와 회전', () => {
  it('회전이 새 토큰을 쓰는 도중에 전체 폐기가 오면, 회전이 끝난 뒤 그 새 토큰까지 지운다', async () => {
    const db = await testDatabase();
    const users = new SqlUserStore(db);
    const refreshTokens = new SqlRefreshTokenStore({ db, ...LONG });
    const user = await users.create({
      email: 'revoke-all@tooday.app',
      password: 'password123',
      name: '전체 폐기',
      requestId: null,
    });
    const deviceA = await refreshTokens.issue(user.id);
    const deviceB = await refreshTokens.issue(user.id);

    let rotations: Promise<RefreshToken | null>[] = [];
    let revokeAll: Promise<void> = Promise.resolve();
    await db.transaction().execute(async (holder) => {
      await holder.selectFrom('refresh_tokens').select('token_hash').where('user_id', '=', user.id).forUpdate().execute();
      rotations = [refreshTokens.rotate(deviceA.token), refreshTokens.rotate(deviceB.token)];
      await waitForLockWaiters(db, 2);
      revokeAll = refreshTokens.revokeAllForUser(user.id);
      await waitForLockWaiters(db, 3);
    });
    const [rotatedA, rotatedB] = await Promise.all(rotations);
    await revokeAll;

    expect(rotatedA).not.toBeNull();
    expect(rotatedB).not.toBeNull();
    expect(await db.selectFrom('refresh_tokens').select('token_hash').where('user_id', '=', user.id).execute()).toEqual([]);
    expect(await refreshTokens.isSessionLive(deviceA.sessionId)).toBe(false);
    expect(await refreshTokens.isSessionLive(deviceB.sessionId)).toBe(false);
    expect(await refreshTokens.rotate(rotatedA?.token ?? '')).toBeNull();
    expect(await refreshTokens.rotate(rotatedB?.token ?? '')).toBeNull();
  });
});

describe('SqlRefreshTokenStore — 세션 폐기와 회전', () => {
  it('회전이 새 토큰을 쓰는 도중에 그 세션 폐기가 오면, 회전이 끝난 뒤 그 새 토큰까지 지운다', async () => {
    const db = await testDatabase();
    const users = new SqlUserStore(db);
    const refreshTokens = new SqlRefreshTokenStore({ db, ...LONG });
    const user = await users.create({
      email: 'revoke-one@tooday.app',
      password: 'password123',
      name: '세션 폐기',
      requestId: null,
    });
    const issued = await refreshTokens.issue(user.id);

    let rotation: Promise<RefreshToken | null> = Promise.resolve(null);
    let revoke: Promise<void> = Promise.resolve();
    await db.transaction().execute(async (holder) => {
      await holder.selectFrom('refresh_tokens').select('token_hash').where('user_id', '=', user.id).forUpdate().execute();
      rotation = refreshTokens.rotate(issued.token);
      await waitForLockWaiters(db, 1);
      revoke = refreshTokens.revoke(issued.token);
      await waitForLockWaiters(db, 2);
    });
    const rotated = await rotation;
    await revoke;

    expect(rotated).not.toBeNull();
    expect(
      await db.selectFrom('refresh_tokens').select('token_hash').where('session_id', '=', issued.sessionId).execute(),
    ).toEqual([]);
    expect(await refreshTokens.isSessionLive(issued.sessionId)).toBe(false);
    expect(await refreshTokens.rotate(rotated?.token ?? '')).toBeNull();
  });
});

describe('SqlRefreshTokenStore — 모든 사용자 폐기와 회전', () => {
  it('회전이 새 토큰을 쓰는 도중에 모든 사용자 폐기가 오면, 회전이 끝난 뒤 그 새 토큰까지 지운다', async () => {
    const db = await testDatabase();
    const users = new SqlUserStore(db);
    const refreshTokens = new SqlRefreshTokenStore({ db, ...LONG });
    const user = await users.create({
      email: 'revoke-everyone@tooday.app',
      password: 'password123',
      name: '모두 폐기',
      requestId: null,
    });
    const issued = await refreshTokens.issue(user.id);

    let rotation: Promise<RefreshToken | null> = Promise.resolve(null);
    let revokeAll: Promise<void> = Promise.resolve();
    await db.transaction().execute(async (holder) => {
      await holder.selectFrom('refresh_tokens').select('token_hash').where('user_id', '=', user.id).forUpdate().execute();
      rotation = refreshTokens.rotate(issued.token);
      await waitForLockWaiters(db, 1);
      revokeAll = refreshTokens.revokeAll();
      await waitForLockWaiters(db, 2);
    });
    const rotated = await rotation;
    await revokeAll;

    expect(rotated).not.toBeNull();
    expect(await db.selectFrom('refresh_tokens').select('token_hash').execute()).toEqual([]);
    expect(await refreshTokens.isSessionLive(issued.sessionId)).toBe(false);
    expect(await refreshTokens.rotate(rotated?.token ?? '')).toBeNull();
  });
});
