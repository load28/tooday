import { describe, expect, it } from 'bun:test';
import { describeOldFormatContract } from '#bff/modules/auth/adapters/refresh-key-contract';
import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { INPUT, LONG } from '#bff/modules/auth/adapters/stores.fixture';
import type { RefreshToken } from '#bff/modules/auth/ports';
import { createPostgresDatabase } from '#bff/platform/db/postgres';
import { pgAppTestUrl, testDatabase, waitForLockWaiters } from '#bff/platform/db/testing';
import { silentLogger } from '#bff/platform/testing';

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

describe('SqlRefreshTokenStore — 앱 세션 폐기와 웹 세션의 쓰기 (T416)', () => {
  it.each([
    ['회전', (store: SqlRefreshTokenStore, web: RefreshToken) => store.rotate(web.token)],
    ['다시 만들기', (store: SqlRefreshTokenStore, _web: RefreshToken, app: RefreshToken) => store.issueChild(app.sessionId)],
  ])('웹 세션의 %s이 커밋되기 전에 앱 세션의 폐기가 와도, 끝난 뒤 그 새 토큰까지 지운다', async (_name, write) => {
    const db = await testDatabase();
    const refreshTokens = new SqlRefreshTokenStore({ db, ...LONG });
    const { id: userId } = await new SqlUserStore(db).create(INPUT);
    const app = await refreshTokens.issue(userId);
    const web = await refreshTokens.issueChild(app.sessionId);
    if (!web) throw new Error('웹 세션을 만들지 못했다');

    let written: Promise<RefreshToken | null> = Promise.resolve(null);
    let revoke: Promise<void> = Promise.resolve();
    await db.transaction().execute(async (holder) => {
      await holder
        .selectFrom('refresh_tokens')
        .select('token_hash')
        .where('session_id', '=', web.sessionId)
        .forUpdate()
        .execute();
      written = write(refreshTokens, web, app);
      await waitForLockWaiters(db, 1);
      revoke = refreshTokens.revoke(app.token);
      await waitForLockWaiters(db, 2);
    });
    const late = await written;
    await revoke;

    expect(late).not.toBeNull();
    expect(await db.selectFrom('refresh_tokens').select('token_hash').execute()).toEqual([]);
    expect(await refreshTokens.isSessionLive(late?.sessionId ?? '')).toBe(false);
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

it('PostgreSQL에는 새 토큰과 갱신 키의 원문이 없고, 키 없이 바꾼 토큰에는 다시 만들 재료가 없다', async () => {
  const db = await testDatabase();
  const store = new SqlRefreshTokenStore({ db, ...LONG });
  const { id: userId } = await new SqlUserStore(db).create(INPUT);
  const refreshKey = 'k'.repeat(43);
  const keyed = await store.issue(userId);
  const keyless = await store.issue(userId);
  const next = await store.rotate(keyed.token, { refreshKey });
  if (!next) throw new Error('갱신이 거절됐다');
  await store.rotate(keyless.token);

  const rows = await db.selectFrom('refresh_tokens').selectAll().execute();
  expect(rows.filter((row) => row.successor_seed !== null).map((row) => row.session_id)).toEqual([keyed.sessionId]);
  const stored = JSON.stringify(rows);
  for (const secret of [refreshKey, keyed.token, next.token]) expect(stored).not.toContain(secret);
});

it('PostgreSQL의 재시도는 연결 하나로 끝나, 연결 풀이 차도 서로 기다리지 않는다', async () => {
  const { id: userId } = await new SqlUserStore(await testDatabase()).create(INPUT);
  const db = createPostgresDatabase({
    url: pgAppTestUrl,
    poolSize: 1,
    timeouts: {
      statementTimeoutMs: 1_000,
      idleInTransactionTimeoutMs: 5_000,
      connectTimeoutMs: 1_000,
      queryResponseTimeoutMs: 5_000,
    },
    logger: silentLogger,
  });
  try {
    const store = new SqlRefreshTokenStore({ db, ...LONG });
    const refreshKey = 'k'.repeat(43);
    const old = await store.issue(userId);
    const next = await store.rotate(old.token, { refreshKey });
    expect((await store.rotate(old.token, { refreshKey }))?.token).toBe(next?.token ?? '');
  } finally {
    await db.destroy();
  }
});
