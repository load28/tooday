import { beforeEach, describe, expect, it } from 'bun:test';
import type { Kysely } from 'kysely';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import type { RefreshTokenStore } from '#bff/modules/auth/ports';
import { RedisSessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { pgAppTestUrl, storedAuditEvents, testDatabase } from '#bff/platform/db/testing';
import { LOG_FORMAT_INVALID } from '#bff/platform/log-format';
import { NODE_ENV_INVALID } from '#bff/platform/node-env';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';

const TTL = { idleTtlMs: 60_000, absoluteTtlMs: 120_000, reuseGraceMs: 0 };

const ID_SPELLINGS = [
  { spelling: '저장된 글자 그대로', spell: (id: string) => id },
  { spelling: '대문자로', spell: (id: string) => id.toUpperCase() },
];

async function runRevokeSessions(args: string[], redisUrl: string | null, envOverrides: Record<string, string | undefined> = {}) {
  const child = Bun.spawn(['bun', 'src/revoke-user-sessions.ts', ...args], {
    cwd: `${import.meta.dir}/..`,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      BFF_LOG_FORMAT: 'json',
      DATABASE_URL: pgAppTestUrl,
      REDIS_URL: redisUrl ?? '',
      ...envOverrides,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  const logs = `${stdout}${stderr}`
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { message: string; userId?: string; field_message?: string });
  return { exitCode, logs, messages: logs.map((log) => log.message) };
}

async function signedUpUser(db: Kysely<DatabaseSchema>, email: string): Promise<string> {
  return (await new SqlUserStore(db).create({ email, password: 'correct-horse-battery', name: 'n', requestId: null })).id;
}

function describeRevokeSessions(
  name: string,
  redisUrl: () => string | null,
  storeFor: (db: Kysely<DatabaseSchema>) => Promise<RefreshTokenStore>,
) {
  describe(name, () => {
    let db: Kysely<DatabaseSchema>;
    let refreshTokens: RefreshTokenStore;
    beforeEach(async () => {
      db = await testDatabase();
      refreshTokens = await storeFor(db);
    });

    it.each(ID_SPELLINGS)('id를 $spelling 넣으면 그 사용자의 세션만 모두 끝내고 무효화 시각을 찍는다', async ({ spell }) => {
      const target = await signedUpUser(db, 'target@test.dev');
      const other = await signedUpUser(db, 'other@test.dev');
      const targetSessions = [await refreshTokens.issue(target), await refreshTokens.issue(target)];
      const otherSession = await refreshTokens.issue(other);
      const before = Math.floor(Date.now() / 1000);
      const signups = await storedAuditEvents();

      const { exitCode, logs } = await runRevokeSessions([spell(target)], redisUrl());

      expect(exitCode).toBe(0);
      expect(logs.find((log) => log.message === 'auth_sessions_revoked_by_operator')?.userId).toBe(target);
      for (const session of targetSessions) {
        expect(await refreshTokens.isSessionLive(session.sessionId)).toBe(false);
        expect(await refreshTokens.rotate(session.token)).toBeNull();
      }
      expect((await new SqlUserStore(db).getSessionCutoff(target)).validAfterSeconds).toBeGreaterThanOrEqual(before);
      expect(await refreshTokens.isSessionLive(otherSession.sessionId)).toBe(true);
      expect(await new SqlUserStore(db).getSessionCutoff(other)).toEqual({ exists: true, validAfterSeconds: null });
      expect(await storedAuditEvents()).toEqual([
        ...signups,
        { event: 'auth_sessions_revoked_by_operator', userId: target, requestId: null },
      ]);
    });

    it('--all-users는 모든 사용자의 세션을 끝내고 sessions_valid_after는 그대로 둔다', async () => {
      const users = [await signedUpUser(db, 'a@test.dev'), await signedUpUser(db, 'b@test.dev')];
      const sessions = [await refreshTokens.issue(users[0] ?? ''), await refreshTokens.issue(users[1] ?? '')];
      const signups = await storedAuditEvents();

      const { exitCode, messages } = await runRevokeSessions(['--all-users'], redisUrl());

      expect(exitCode).toBe(0);
      expect(messages).toContain('auth_all_sessions_revoked_by_operator');
      for (const session of sessions) {
        expect(await refreshTokens.isSessionLive(session.sessionId)).toBe(false);
        expect(await refreshTokens.rotate(session.token)).toBeNull();
      }
      for (const userId of users) {
        expect(await new SqlUserStore(db).getSessionCutoff(userId)).toEqual({ exists: true, validAfterSeconds: null });
      }
      expect(await storedAuditEvents()).toEqual(signups);
    });

    it('인자가 UUID 하나나 --all-users 하나가 아니면 아무것도 바꾸지 않고 1로 끝난다', async () => {
      const target = await signedUpUser(db, 'target@test.dev');
      const session = await refreshTokens.issue(target);
      const signups = await storedAuditEvents();

      for (const args of [[], ['not-a-uuid'], [target, target], ['--all'], ['--all-users', target], [target, '--all-users']]) {
        expect((await runRevokeSessions(args, redisUrl())).exitCode).toBe(1);
      }
      expect(await refreshTokens.isSessionLive(session.sessionId)).toBe(true);
      expect(await new SqlUserStore(db).getSessionCutoff(target)).toEqual({ exists: true, validAfterSeconds: null });
      expect(await storedAuditEvents()).toEqual(signups);
    });

    it('없는 사용자면 1로 끝난다', async () => {
      const { exitCode, messages } = await runRevokeSessions(['0190a000-0000-7000-8000-000000000009'], redisUrl());

      expect(exitCode).toBe(1);
      expect(messages).toEqual(['revoke_user_sessions_user_not_found']);
      expect(await storedAuditEvents()).toEqual([]);
    });
  });
}

describe('운영자 세션 폐기 도구 — Redis에 닿지 않을 때', () => {
  it('cutoff를 찍은 뒤 폐기에서 실패하면 실패를 남기고 1로 끝난다', async () => {
    const db = await testDatabase();
    const target = await signedUpUser(db, 'target@test.dev');
    const before = Math.floor(Date.now() / 1000);

    const { exitCode, logs, messages } = await runRevokeSessions([target], 'redis://127.0.0.1:1');

    expect(exitCode).toBe(1);
    expect(messages).toContain('revoke_user_sessions_failed');
    // JSON 로그는 예약 키 message를 field_message로 옮긴다(buildLogRecord)
    expect(logs.find((log) => log.message === 'revoke_user_sessions_failed')).toMatchObject({
      userId: target,
      field_message: 'redis smembers timed out after 1000ms',
    });
    expect((await new SqlUserStore(db).getSessionCutoff(target)).validAfterSeconds).toBeGreaterThanOrEqual(before);
    expect((await storedAuditEvents()).map((row) => row.event)).toEqual(['auth_signup', 'auth_sessions_revoked_by_operator']);
  });
});

describe('운영자 세션 폐기 도구 — 모든 사용자, Redis에 닿지 않을 때', () => {
  it('실패를 남기고 1로 끝난다', async () => {
    await testDatabase();

    const { exitCode, logs, messages } = await runRevokeSessions(['--all-users'], 'redis://127.0.0.1:1');

    expect(exitCode).toBe(1);
    expect(messages).toContain('revoke_all_sessions_failed');
    expect(logs.find((log) => log.message === 'revoke_all_sessions_failed')?.field_message).toBe(
      'redis send timed out after 1000ms',
    );
    expect(messages).not.toContain('auth_all_sessions_revoked_by_operator');
  });
});

describe('운영자 세션 폐기 도구 — 로거를 만든 뒤 처리되지 않은 오류', () => {
  it('REDIS_URL이 Redis 주소가 아니면 process_fatal_error 한 줄을 남기고 1로 끝난다', async () => {
    const { exitCode, logs } = await runRevokeSessions(['--all-users'], 'http://x');

    expect(exitCode).toBe(1);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ level: 'error', message: 'process_fatal_error' });
    expect(logs[0]?.field_message).toStartWith('Expected url protocol to be one of redis');
  });
});

describe('운영자 세션 폐기 도구 — 설정 오류', () => {
  it('프로덕션에서 DATABASE_URL이 없으면 process_fatal_error 한 줄을 남기고 1로 끝난다', async () => {
    const { exitCode, logs } = await runRevokeSessions(['--all-users'], null, { NODE_ENV: 'production', DATABASE_URL: '' });

    expect(exitCode).toBe(1);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      level: 'error',
      message: 'process_fatal_error',
      field_message: 'DATABASE_URL은 프로덕션에서 필수다 (미설정 시 개발용 로컬 DB로 붙는 것을 막는다).',
    });
  });
});

describe('운영자 세션 폐기 도구 — 규칙 밖 NODE_ENV (T202)', () => {
  it('BFF_LOG_FORMAT 없이도 process_fatal_error 한 줄(JSON)을 남기고 1로 끝난다', async () => {
    const { exitCode, logs } = await runRevokeSessions(['--all-users'], null, {
      NODE_ENV: 'production\n',
      BFF_LOG_FORMAT: undefined,
    });

    expect(exitCode).toBe(1);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ level: 'error', message: 'process_fatal_error', field_message: NODE_ENV_INVALID });
  });
});

describe('운영자 세션 폐기 도구 — 규칙 밖 BFF_LOG_FORMAT (T205)', () => {
  it('process_fatal_error 한 줄(JSON)을 남기고 1로 끝난다', async () => {
    const { exitCode, logs } = await runRevokeSessions(['--all-users'], null, { BFF_LOG_FORMAT: 'JSON' });

    expect(exitCode).toBe(1);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ level: 'error', message: 'process_fatal_error', field_message: LOG_FORMAT_INVALID });
  });
});

describeRevokeSessions(
  '운영자 세션 폐기 도구 — PostgreSQL 저장소',
  () => null,
  async (db) => new SqlRefreshTokenStore({ db, ...TTL }),
);

describe.skipIf(!redisTestUrl)('운영자 세션 폐기 도구 — Redis 저장소', () => {
  describeRevokeSessions(
    'Redis 리프레시 저장소',
    () => redisTestUrl,
    async () => new RedisRefreshTokenStore({ redis: await testRedis(), ...TTL }),
  );

  it.each(ID_SPELLINGS)('id를 $spelling 넣으면 다른 인스턴스가 읽는 무효화 시각 캐시도 새 값으로 바꾼다', async ({ spell }) => {
    const db = await testDatabase();
    const redis = await testRedis();
    const target = await signedUpUser(db, 'target@test.dev');
    const cache = new RedisSessionCutoffCache(redis, 30_000);
    await cache.fill(target, { exists: true, validAfterSeconds: null });
    const before = Math.floor(Date.now() / 1000);

    expect((await runRevokeSessions([spell(target)], redisTestUrl)).exitCode).toBe(0);

    expect((await cache.get(target))?.validAfterSeconds).toBeGreaterThanOrEqual(before);
  });
});
