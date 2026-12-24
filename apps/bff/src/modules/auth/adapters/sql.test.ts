import { describe, expect, it, setSystemTime } from 'bun:test';
import { sql } from 'kysely';
import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { unboundedPasswordHasher } from '#bff/modules/auth/password';
import type { RefreshToken, UserStore, VerifiedPassword } from '#bff/modules/auth/ports';
import {
  storedAuditEvents,
  testDatabase,
  waitForLockWaiters,
  withFailingAuditInsert,
  withFailingUserCommit,
  withFailingUserUpdate,
} from '#bff/platform/db/testing';
import { newId } from '#bff/platform/ids';

const LONG = { idleTtlMs: 60_000, absoluteTtlMs: 120_000, reuseGraceMs: 0 };

describe('SqlRefreshTokenStore — 세션의 수명', () => {
  it('idle 수명을 줄여 배포한 뒤 갱신했으면, 더 늦게 만료되는 옛 토큰이 남아 있어도 마지막 토큰과 함께 끝난다 (T319)', async () => {
    const db = await testDatabase();
    const user = await new SqlUserStore(db).create({ email: 'idle@tooday.app', password: 'pw', name: '수명', requestId: null });
    const before = new SqlRefreshTokenStore({ db, ...LONG });
    const after = new SqlRefreshTokenStore({ db, ...LONG, idleTtlMs: 10_000 });
    const start = Date.now();
    try {
      setSystemTime(new Date(start));
      const issued = await before.issue(user.id);
      await after.rotate(issued.token);
      setSystemTime(new Date(start + 10_000 - 1));
      expect(await after.isSessionLive(issued.sessionId)).toBe(true);
      setSystemTime(new Date(start + 10_000));
      expect(await after.isSessionLive(issued.sessionId)).toBe(false);
    } finally {
      setSystemTime();
    }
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
      await holder.selectFrom('users').select('id').where('id', '=', user.id).forUpdate().execute();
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
      await holder.selectFrom('users').select('id').where('id', '=', user.id).forUpdate().execute();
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
      await holder.selectFrom('users').select('id').where('id', '=', user.id).forUpdate().execute();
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

describe('SqlUserStore — 비밀번호 교체와 세션 무효화 시각', () => {
  for (const column of ['password_hash', 'sessions_valid_after'] as const) {
    it(`${column} 쓰기가 실패하면 비밀번호와 무효화 시각이 모두 그대로다`, async () => {
      const db = await testDatabase();
      const users = new SqlUserStore(db);
      const user = await users.create({ email: 'replace@tooday.app', password: 'password123', name: '교체', requestId: null });
      const verified = await users.verifyPasswordById({ userId: user.id, password: 'password123' });
      if (!verified) throw new Error('비밀번호 확인이 실패했다');
      await users.setSessionsValidAfter({
        userId: user.id,
        validAfterSeconds: 1_700_000_000,
        event: 'auth_logout_all',
        requestId: null,
      });

      const recorded = await storedAuditEvents();

      await withFailingUserUpdate(column, async () => {
        await expect(users.replacePassword({ verified, newPassword: 'new-password-1', requestId: null })).rejects.toThrow(
          'injected users update failure',
        );
      });

      expect(await users.isPasswordCurrent(verified)).toBe(true);
      expect(await users.verifyPasswordById({ userId: user.id, password: 'new-password-1' })).toBeNull();
      expect(await users.getSessionCutoff(user.id)).toEqual({ exists: true, validAfterSeconds: 1_700_000_000 });
      expect(await storedAuditEvents()).toEqual(recorded);
    });
  }
});

describe('SqlUserStore — 계정을 바꾸는 쓰기와 감사 기록', () => {
  async function accountWithData() {
    const db = await testDatabase();
    const users = new SqlUserStore(db);
    const user = await users.create({ email: 'audit@tooday.app', password: 'password123', name: '감사', requestId: null });
    const verified = await users.verifyPasswordById({ userId: user.id, password: 'password123' });
    if (!verified) throw new Error('비밀번호 확인이 실패했다');
    const projectId = newId();
    await db
      .insertInto('projects')
      .values({ id: projectId, user_id: user.id, name: '프로젝트', color: 'blue', position: 'a0' })
      .execute();
    await db
      .insertInto('tasks')
      .values({
        id: newId(),
        user_id: user.id,
        project_id: projectId,
        title: '할 일',
        date: '2026-07-04',
        start_at: '10:00',
        duration_min: 30,
        status: 'todo',
        position: 'a0',
      })
      .execute();
    const stored = async () => ({
      users: await db.selectFrom('users').selectAll().execute(),
      projects: await db.selectFrom('projects').selectAll().execute(),
      tasks: await db.selectFrom('tasks').selectAll().execute(),
      auditEvents: await storedAuditEvents(),
    });
    return { users, verified, stored };
  }

  const writes: { name: string; write: (users: UserStore, verified: VerifiedPassword) => Promise<unknown> }[] = [
    {
      name: 'create',
      write: (users) => users.create({ email: 'second@tooday.app', password: 'password123', name: '둘째', requestId: null }),
    },
    {
      name: 'replacePassword',
      write: (users, verified) => users.replacePassword({ verified, newPassword: 'new-password-1', requestId: null }),
    },
    {
      name: 'setSessionsValidAfter',
      write: (users, { userId }) =>
        users.setSessionsValidAfter({
          userId,
          validAfterSeconds: 1_700_000_000,
          event: 'auth_logout_all',
          requestId: null,
        }),
    },
    { name: 'deleteAccount', write: (users, verified) => users.deleteAccount({ verified, requestId: null }) },
  ];
  for (const { name, write } of writes) {
    it(`감사 기록이 실패하면 ${name}도 실패하고 사용자·프로젝트·태스크가 모두 그대로다`, async () => {
      const { users, verified, stored } = await accountWithData();
      const before = await stored();

      await withFailingAuditInsert(async () => {
        await expect(write(users, verified)).rejects.toThrow('injected audit insert failure');
      });

      expect(await stored()).toEqual(before);
    });

    it(`${name}의 커밋이 실패하면 감사 기록도 남지 않는다`, async () => {
      const { users, verified, stored } = await accountWithData();
      const before = await stored();

      await withFailingUserCommit(async () => {
        await expect(write(users, verified)).rejects.toThrow('injected commit failure');
      });

      expect(await stored()).toEqual(before);
    });
  }

  it('비밀번호를 해시하는 동안에는 트랜잭션을 열어 두지 않는다', async () => {
    const db = await testDatabase();
    const openDuringHash: number[] = [];
    const users = new SqlUserStore(db, {
      ...unboundedPasswordHasher,
      hash: async (password) => {
        const { rows } = await sql<{ open: number }>`
          select count(*)::int as open from pg_stat_activity
          where datname = current_database() and state = 'idle in transaction'
        `.execute(db);
        openDuringHash.push(...rows.map((row) => row.open));
        return unboundedPasswordHasher.hash(password);
      },
    });
    const user = await users.create({ email: 'hash@tooday.app', password: 'password123', name: '해시', requestId: null });
    const verified = await users.verifyPasswordById({ userId: user.id, password: 'password123' });
    if (!verified) throw new Error('비밀번호 확인이 실패했다');
    expect(await users.replacePassword({ verified, newPassword: 'new-password-1', requestId: null })).not.toBeNull();

    expect(openDuringHash).toEqual([0, 0]);
  });
});

interface PasswordGuardedWrite {
  name: string;
  write: (users: UserStore, verified: VerifiedPassword) => Promise<unknown>;
  refused: unknown;
}

describe('SqlUserStore — 아직 커밋되지 않은 비밀번호 변경과 겹친 쓰기', () => {
  const writes: PasswordGuardedWrite[] = [
    {
      name: 'replacePassword',
      write: (users, verified) => users.replacePassword({ verified, newPassword: 'new-password-1', requestId: null }),
      refused: null,
    },
    { name: 'deleteAccount', write: (users, verified) => users.deleteAccount({ verified, requestId: null }), refused: false },
  ];
  for (const { name, write, refused } of writes) {
    it(`${name}는 앞선 변경이 커밋되기를 기다린 뒤, 바뀐 비밀번호를 보고 쓰지 않는다`, async () => {
      const db = await testDatabase();
      const users = new SqlUserStore(db);
      const user = await users.create({ email: 'overlap@tooday.app', password: 'password123', name: '겹침', requestId: null });
      const verified = await users.verifyPasswordById({ userId: user.id, password: 'password123' });
      if (!verified) throw new Error('비밀번호 확인이 실패했다');

      let writing: Promise<unknown> = Promise.resolve();
      await db.transaction().execute(async (holder) => {
        await holder.updateTable('users').set({ password_hash: 'committed-first' }).where('id', '=', user.id).execute();
        writing = write(users, verified);
        await waitForLockWaiters(db, 1);
      });

      expect(await writing).toBe(refused);
      expect(await db.selectFrom('users').select(['password_hash', 'sessions_valid_after']).execute()).toEqual([
        { password_hash: 'committed-first', sessions_valid_after: null },
      ]);
    });
  }
});
