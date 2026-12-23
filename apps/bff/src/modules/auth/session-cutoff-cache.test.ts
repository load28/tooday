import { describe, expect, it, setSystemTime } from 'bun:test';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { InMemoryRefreshTokenStore, InMemoryUserStore } from '#bff/modules/auth/adapters/memory';
import type { ReplacedPassword, SessionCutoff, UserStore, VerifiedPassword } from '#bff/modules/auth/ports';
import {
  CachedSessionCutoffUserStore,
  DEFAULT_SESSION_CUTOFF_REDIS_TIMEOUT_MS,
  decodeSessionCutoff,
  encodeSessionCutoff,
  LruSessionCutoffCache,
  RedisSessionCutoffCache,
  SESSION_CUTOFF_KEY_PREFIX,
  type SessionCutoffCache,
  shouldReplaceCutoff,
} from '#bff/modules/auth/session-cutoff-cache';
import { checkSession } from '#bff/modules/auth/session-liveness';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';
import { recordingLogger, rejectionOf, silentLogger } from '#bff/platform/testing';

const SECRET = 'test-only-not-a-secret-cutoff-cache';
const warnThrottled = () => {};
const quiet = { logger: silentLogger };
const retryWindow = { everyMs: 0, withinMs: 0 };
const TTL_MS = 30_000;
const NONE: SessionCutoff = { exists: true, validAfterSeconds: null };
const DELETED: SessionCutoff = { exists: false, validAfterSeconds: null };
const at = (validAfterSeconds: number): SessionCutoff => ({ exists: true, validAfterSeconds });

/** LRU·Redis 공통 계약 — 늦은 fill이 새 값을 되돌리지 않고, set은 단조(이른 값·삭제 표시 유지)다 */
function cacheContract(name: string, make: () => Promise<SessionCutoffCache>, { skip = false } = {}) {
  describe.skipIf(skip)(`${name} — 경합 보호 (T052 C)`, () => {
    it('늦은 fill은 덮어쓴 cutoff를 옛 값으로 되돌리지 않는다', async () => {
      const cache = await make();
      await cache.set('u1', at(200));
      await cache.fill('u1', at(100));
      await cache.fill('u1', NONE);
      expect(await cache.get('u1')).toEqual(at(200));
    });

    it('set은 더 이른 cutoff를 무시하고, 삭제 표시는 이후 쓰기로도 바뀌지 않는다', async () => {
      const cache = await make();
      await cache.fill('u1', NONE);
      await cache.set('u1', at(100));
      expect(await cache.get('u1')).toEqual(at(100));
      await cache.set('u1', at(200));
      expect(await cache.get('u1')).toEqual(at(200));
      await cache.set('u1', at(150));
      expect(await cache.get('u1')).toEqual(at(200));
      await cache.set('u1', at(200));
      expect(await cache.get('u1')).toEqual(at(200));
      await cache.set('u1', DELETED);
      expect(await cache.get('u1')).toEqual(DELETED);
      await cache.set('u1', at(300));
      expect(await cache.get('u1')).toEqual(DELETED);
      await cache.fill('u1', at(400));
      expect(await cache.get('u1')).toEqual(DELETED);
    });
  });
}

cacheContract('LruSessionCutoffCache', async () => new LruSessionCutoffCache({ ttlMs: TTL_MS }));

/** getSessionCutoff 호출 수를 세는 UserStore(= DB 조회 수) */
function countingStore(inner: InMemoryUserStore): { store: UserStore; reads: () => number } {
  let reads = 0;
  const store: UserStore = {
    create: (input) => inner.create(input),
    verifySignup: (input) => inner.verifySignup(input),
    verifyCredentials: (input) => inner.verifyCredentials(input),
    verifyPasswordById: (input) => inner.verifyPasswordById(input),
    replacePassword: (input) => inner.replacePassword(input),
    isPasswordCurrent: (verified) => inner.isPasswordCurrent(verified),
    deleteAccount: (input) => inner.deleteAccount(input),
    getSessionCutoff: (userId) => {
      reads += 1;
      return inner.getSessionCutoff(userId);
    },
    setSessionsValidAfter: (input) => inner.setSessionsValidAfter(input),
  };
  return { store, reads: () => reads };
}

async function seedUser() {
  const db = new InMemoryUserStore();
  const password = 'correct-horse-battery';
  const user = await db.create({ email: 'cache@tooday.app', password, name: '캐시', requestId: null });
  const verified = await db.verifyPasswordById({ userId: user.id, password });
  if (!verified) throw new Error('비밀번호 확인이 실패했다');
  return { db, user, verified };
}

/** 조회가 늘 실패하는 캐시를 단 저장소 — at(ms)으로 시스템 시각을 기준 시각 + ms로 옮긴다(끝나면 setSystemTime()으로 되돌린다) */
async function readFailingStore() {
  const { db, user } = await seedUser();
  const readFails: SessionCutoffCache = {
    backend: 'redis',
    get: () => Promise.reject(new Error('read down')),
    fill: async () => {},
    set: async () => {},
  };
  const { lines, logger } = recordingLogger();
  const users = new CachedSessionCutoffUserStore(db, readFails, { logger });
  const start = Date.UTC(2026, 11, 16);
  const at = (ms: number) => setSystemTime(new Date(start + ms));
  return { lines, users, userId: user.id, at };
}

describe('LruSessionCutoffCache (T052 C)', () => {
  it('TTL이 지나면 미스, 최대 개수를 넘으면 가장 오래 안 쓴 항목부터 내보낸다', async () => {
    let now = 0;
    const cache = new LruSessionCutoffCache({ ttlMs: 100, maxEntries: 2, now: () => now });
    await cache.set('a', at(1));
    await cache.set('b', at(2));
    await cache.get('a'); // a를 최근 사용으로
    await cache.set('c', at(3)); // b가 밀려난다
    expect(await cache.get('b')).toBeUndefined();
    expect(await cache.get('a')).toEqual(at(1));
    expect(await cache.get('c')).toEqual(at(3));
    expect(cache.size).toBe(2);
    now = 100;
    expect(await cache.get('a')).toBeUndefined();
  });

  it('같은 cutoff로 다시 쓰면 TTL만 갱신하고, 저장할 수 없는 값(cutoff 없음)은 거절한다', async () => {
    let now = 0;
    const cache = new LruSessionCutoffCache({ ttlMs: 100, now: () => now });
    await cache.set('u', at(200));
    now = 90;
    await cache.set('u', at(200)); // 같은 값 — 허용, TTL 갱신
    now = 180;
    expect(await cache.get('u')).toEqual(at(200));
    now = 281;
    expect(await cache.get('u')).toBeUndefined();
    await expect(cache.set('u', NONE)).rejects.toThrow('cutoff or a deletion');
  });
});

describe('세션 cutoff 인코딩·단조 규칙', () => {
  it('왕복하고, 알 수 없는 값은 미스로 본다', () => {
    for (const value of [NONE, DELETED, at(0), at(1_700_000_000)]) {
      expect(decodeSessionCutoff(encodeSessionCutoff(value))).toEqual(value);
    }
    expect(decodeSessionCutoff(null)).toBeUndefined();
    expect(decodeSessionCutoff('garbage')).toBeUndefined();
    expect(decodeSessionCutoff('-1')).toBeUndefined();
  });

  it('삭제 표시는 최종이고, 더 이른 cutoff로는 후퇴하지 않는다', () => {
    expect(shouldReplaceCutoff(undefined, at(1))).toBe(true);
    expect(shouldReplaceCutoff(NONE, at(1))).toBe(true);
    expect(shouldReplaceCutoff(at(200), at(200))).toBe(true);
    expect(shouldReplaceCutoff(at(200), at(150))).toBe(false);
    expect(shouldReplaceCutoff(at(200), DELETED)).toBe(true);
    expect(shouldReplaceCutoff(DELETED, at(300))).toBe(false);
    expect(shouldReplaceCutoff(DELETED, NONE)).toBe(false);
  });
});

describe('CachedSessionCutoffUserStore — 인스턴스 LRU (T052 C)', () => {
  it('로거를 빠뜨리면 타입 오류다', () => {
    const cache = new LruSessionCutoffCache({ ttlMs: TTL_MS });
    // @ts-expect-error
    expect(new CachedSessionCutoffUserStore(new InMemoryUserStore(), cache, {})).toBeDefined();
    // @ts-expect-error
    expect(() => new CachedSessionCutoffUserStore(new InMemoryUserStore(), cache)).toThrow();
  });

  it('캐시 적중이면 DB 조회 0회, 같은 인스턴스 변경은 즉시 반영된다', async () => {
    const { db, user, verified } = await seedUser();
    const { store, reads } = countingStore(db);
    const users = new CachedSessionCutoffUserStore(store, new LruSessionCutoffCache({ ttlMs: TTL_MS }), quiet);

    expect(await users.getSessionCutoff(user.id)).toEqual({ exists: true, validAfterSeconds: null });
    expect(reads()).toBe(1);
    for (let i = 0; i < 5; i += 1) await users.getSessionCutoff(user.id);
    expect(reads()).toBe(1); // 적중 — DB 조회 0회 추가

    await users.setSessionsValidAfter({ userId: user.id, validAfterSeconds: 1234, event: 'auth_logout_all', requestId: null });
    expect(await users.getSessionCutoff(user.id)).toEqual({ exists: true, validAfterSeconds: 1234 });
    expect(reads()).toBe(1);

    expect(await users.deleteAccount({ verified, requestId: null })).toBe(true);
    expect(await users.getSessionCutoff(user.id)).toEqual({ exists: false, validAfterSeconds: null });
    expect(reads()).toBe(1);
  });

  it('다른 인스턴스(별도 LRU)는 TTL 안에서만 옛 값을 쓴다 — TTL이 지나면 옛 토큰 401', async () => {
    const { db, user } = await seedUser();
    let now = 0;
    const instanceA = new CachedSessionCutoffUserStore(db, new LruSessionCutoffCache({ ttlMs: TTL_MS, now: () => now }), quiet);
    const instanceB = new CachedSessionCutoffUserStore(db, new LruSessionCutoffCache({ ttlMs: TTL_MS, now: () => now }), quiet);
    const refreshTokens = new InMemoryRefreshTokenStore({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const accessTokens = createAccessTokenService({ secret: SECRET, previousSecret: null, ttlMs: 120_000 });
    const issued = await refreshTokens.issue(user.id);
    const token = await accessTokens.sign({ userId: user.id, sessionId: issued.sessionId });
    const onB = () => checkSession({ token, accessTokens, refreshTokens, users: instanceB, warnThrottled, retryWindow });

    expect(await onB()).toHaveProperty('status', 'live'); // B 캐시에 cutoff 없음이 채워진다
    await instanceA.setSessionsValidAfter({
      userId: user.id,
      validAfterSeconds: Math.floor(Date.now() / 1000) + 1,
      event: 'auth_logout_all',
      requestId: null,
    });
    now = TTL_MS - 1;
    expect(await onB()).toHaveProperty('status', 'live'); // 잔여 지연(완화) — TTL 이내
    now = TTL_MS;
    expect(await onB()).toHaveProperty('status', 'rejected');
  });

  it('캐시 조회가 실패하면 DB로 폴백하고, 경고는 1분에 한 번만 남긴다', async () => {
    const { db, user } = await seedUser();
    const broken: SessionCutoffCache = {
      backend: 'redis',
      get: () => Promise.reject(new Error('redis timeout')),
      fill: () => Promise.reject(new Error('redis timeout')),
      set: async () => {},
    };
    const { lines, logger } = recordingLogger();
    const users = new CachedSessionCutoffUserStore(db, broken, { logger });
    expect(await users.getSessionCutoff(user.id)).toEqual(NONE);
    expect(await users.getSessionCutoff(user.id)).toEqual(NONE);
    const warnings = lines.filter((line) => line.message === 'session_cutoff_cache_error');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.fields).toMatchObject({ fallback: 'database', backend: 'redis', op: 'read' });
  });

  it('조회 실패 뒤 1분 안의 채우기 실패는 같은 창이라 건너뛴다 — read·fill은 원인이 같은 캐시', async () => {
    const { db, user } = await seedUser();
    const broken: SessionCutoffCache = {
      backend: 'redis',
      get: () => Promise.reject(new Error('read down')),
      fill: () => Promise.reject(new Error('fill down')),
      set: async () => {},
    };
    const { lines, logger } = recordingLogger();
    const users = new CachedSessionCutoffUserStore(db, broken, { logger });
    expect(await users.getSessionCutoff(user.id)).toEqual(NONE);
    await Bun.sleep(0);
    expect(lines).toEqual([
      {
        level: 'warn',
        message: 'session_cutoff_cache_error',
        fields: { op: 'read', backend: 'redis', fallback: 'database', message: 'read down', suppressed: 0 },
      },
    ]);
  });

  it('1분이 지나면 다시 남기고, 그 사이 건너뛴 횟수를 싣는다', async () => {
    const { lines, users, userId, at } = await readFailingStore();
    try {
      at(0);
      for (let i = 0; i < 3; i += 1) await users.getSessionCutoff(userId);
      at(60_000);
      await users.getSessionCutoff(userId);
    } finally {
      setSystemTime();
    }
    expect(lines.map((line) => line.fields)).toEqual([
      { op: 'read', backend: 'redis', fallback: 'database', message: 'read down', suppressed: 0 },
      { op: 'read', backend: 'redis', fallback: 'database', message: 'read down', suppressed: 2 },
    ]);
  });

  it('1분이 되기 직전(59.999초)에는 다시 남기지 않는다', async () => {
    const { lines, users, userId, at } = await readFailingStore();
    try {
      at(0);
      await users.getSessionCutoff(userId);
      at(59_999);
      await users.getSessionCutoff(userId);
    } finally {
      setSystemTime();
    }
    expect(lines).toHaveLength(1);
  });

  it('캐시도 DB도 실패하면 던진다 — checkSession이 unverifiable로 거부(fail-closed)', async () => {
    const { db, user } = await seedUser();
    const broken: SessionCutoffCache = {
      backend: 'redis',
      get: () => Promise.reject(new Error('redis down')),
      fill: async () => {},
      set: async () => {},
    };
    const failingDb = countingStore(db).store;
    failingDb.getSessionCutoff = () => Promise.reject(new Error('db down'));
    const users = new CachedSessionCutoffUserStore(failingDb, broken, quiet);
    await expect(users.getSessionCutoff(user.id)).rejects.toThrow('db down');
  });

  it('미스면 DB 값을 바로 돌려주고, 캐시 채우기는 기다리지 않는다', async () => {
    const { db, user } = await seedUser();
    const fills: [string, SessionCutoff][] = [];
    const slowFill: SessionCutoffCache = {
      backend: 'redis',
      get: async () => undefined,
      fill: (id, value) => {
        fills.push([id, value]);
        return new Promise<void>(() => {});
      },
      set: async () => {},
    };
    const users = new CachedSessionCutoffUserStore(db, slowFill, quiet);
    const answered = await Promise.race([users.getSessionCutoff(user.id), Bun.sleep(0).then(() => 'waited for fill')]);
    expect(answered).toEqual(NONE);
    expect(fills).toEqual([[user.id, NONE]]);
  });

  it('응답 뒤에 실패한 캐시 채우기는 경고로 남는다', async () => {
    const { db, user } = await seedUser();
    let failFill!: (error: Error) => void;
    const lateFailure: SessionCutoffCache = {
      backend: 'redis',
      get: async () => undefined,
      fill: () =>
        new Promise<void>((_, reject) => {
          failFill = reject;
        }),
      set: async () => {},
    };
    const { lines, logger } = recordingLogger();
    const users = new CachedSessionCutoffUserStore(db, lateFailure, { logger });
    expect(await users.getSessionCutoff(user.id)).toEqual(NONE);
    expect(lines).toEqual([]);
    failFill(new Error('redis timeout'));
    await Bun.sleep(0);
    const warnings = lines.filter((line) => line.message === 'session_cutoff_cache_error');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.fields).toMatchObject({ op: 'fill', fallback: 'database', backend: 'redis' });
  });

  it('캐시 쓰기가 실패해도 요청은 성공하고, error 로그 뒤 DB 최신 값으로 재시도한다', async () => {
    const { db, user } = await seedUser();
    const memory = new LruSessionCutoffCache({ ttlMs: TTL_MS });
    let failures = 2;
    const flaky: SessionCutoffCache = {
      backend: 'redis',
      get: (id) => memory.get(id),
      fill: (id, value) => memory.fill(id, value),
      set: async (id, value) => {
        if (failures > 0) {
          failures -= 1;
          throw new Error('redis down');
        }
        await memory.set(id, value);
      },
    };
    const { lines, logger } = recordingLogger();
    const users = new CachedSessionCutoffUserStore(db, flaky, { logger, writeRetryDelaysMs: [5, 5, 5] });
    await users.getSessionCutoff(user.id); // 옛 값(cutoff 없음)으로 데워 둔다
    // DB 쓰기는 성공, 캐시 쓰기 실패
    await users.setSessionsValidAfter({
      userId: user.id,
      validAfterSeconds: 1_700_000_500,
      event: 'auth_logout_all',
      requestId: null,
    });
    expect(lines.filter((line) => line.message === 'session_cutoff_cache_write_failed')).toEqual([
      {
        level: 'error',
        message: 'session_cutoff_cache_write_failed',
        fields: { userId: user.id, backend: 'redis', message: 'redis down' },
      },
    ]);
    // 재시도 전에도 요청은 이미 성공했고, DB 값은 새 cutoff다
    // 캐시는 아직 옛 값일 수 있으므로 DB를 직접 확인
    expect(await db.getSessionCutoff(user.id)).toEqual(at(1_700_000_500));
    await Bun.sleep(40);
    expect(await users.getSessionCutoff(user.id)).toEqual(at(1_700_000_500));
    expect(failures).toBe(0);
  });

  it('replacePassword는 저장소가 돌려준 시각을 그대로 캐시에 쓰고, 결과를 그대로 돌려준다', async () => {
    const { db, user, verified } = await seedUser();
    const { store, reads } = countingStore(db);
    const stored: ReplacedPassword = { verified: { userId: user.id, version: 'next' }, validAfterSeconds: 1_700_000_500 };
    const replacing: UserStore = { ...store, replacePassword: async () => stored };
    const users = new CachedSessionCutoffUserStore(replacing, new LruSessionCutoffCache({ ttlMs: TTL_MS }), quiet);
    expect(await users.replacePassword({ verified, newPassword: 'brand-new-password-9', requestId: null })).toEqual(stored);
    expect(await users.getSessionCutoff(user.id)).toEqual(at(1_700_000_500));
    expect(reads()).toBe(0);
  });

  it('확인한 비밀번호가 더는 유효하지 않아 바꾸거나 지우지 못했으면 캐시에 쓰지 않는다', async () => {
    const { db, user } = await seedUser();
    const writes: SessionCutoff[] = [];
    const recording: SessionCutoffCache = {
      backend: 'redis',
      get: async () => undefined,
      fill: async () => {},
      set: async (_id, value) => void writes.push(value),
    };
    const users = new CachedSessionCutoffUserStore(db, recording, quiet);
    const stale: VerifiedPassword = { userId: user.id, version: 'stale' };

    expect(await users.isPasswordCurrent(stale)).toBe(false);
    expect(await users.replacePassword({ verified: stale, newPassword: 'brand-new-password-9', requestId: null })).toBeNull();
    expect(await users.deleteAccount({ verified: stale, requestId: null })).toBe(false);

    expect(writes).toEqual([]);
    expect(await users.getSessionCutoff(user.id)).toEqual(NONE);
  });

  it('가입 키의 확인을 저장소에 그대로 넘긴다 (T280)', async () => {
    const users = new CachedSessionCutoffUserStore(new InMemoryUserStore(), new LruSessionCutoffCache({ ttlMs: TTL_MS }), quiet);
    const input = { email: 'resume@tooday.app', password: 'old-password-1', signupKey: crypto.randomUUID() };
    const user = await users.create({ ...input, name: '이어 가기', requestId: null });
    expect((await users.verifySignup(input))?.user).toEqual(user);
    expect(await users.verifySignup({ ...input, signupKey: crypto.randomUUID() })).toBeNull();
  });

  it('감사 기록에 남을 이벤트 이름과 요청 id를 바꾸지 않고 저장소에 넘긴다', async () => {
    const db = new InMemoryUserStore();
    const users = new CachedSessionCutoffUserStore(db, new LruSessionCutoffCache({ ttlMs: TTL_MS }), quiet);
    const user = await users.create({
      email: 'audit@tooday.app',
      password: 'old-password-1',
      name: '기록',
      requestId: 'req-signup',
    });
    const cutoffEvents = ['auth_logout_all', 'auth_sessions_revoked_by_operator', 'auth_account_delete_started'] as const;
    for (const event of cutoffEvents) {
      await users.setSessionsValidAfter({ userId: user.id, validAfterSeconds: 1_700_000_500, event, requestId: `req-${event}` });
    }
    const verified = await users.verifyPasswordById({ userId: user.id, password: 'old-password-1' });
    if (!verified) throw new Error('비밀번호 확인이 실패했다');
    const replaced = await users.replacePassword({ verified, newPassword: 'brand-new-password-9', requestId: 'req-change' });
    if (!replaced) throw new Error('비밀번호 교체가 거절됐다');
    await users.deleteAccount({ verified: replaced.verified, requestId: 'req-delete' });

    expect(db.auditEvents).toEqual([
      { event: 'auth_signup', userId: user.id, requestId: 'req-signup' },
      ...cutoffEvents.map((event) => ({ event, userId: user.id, requestId: `req-${event}` })),
      { event: 'auth_password_changed', userId: user.id, requestId: 'req-change' },
      { event: 'auth_account_deleted', userId: user.id, requestId: 'req-delete' },
    ]);
  });

  it('replacePassword가 실패하면 캐시에 쓰지 않는다', async () => {
    const { db, user, verified } = await seedUser();
    const { store } = countingStore(db);
    const cache = new LruSessionCutoffCache({ ttlMs: TTL_MS });
    const failing: UserStore = { ...store, replacePassword: () => Promise.reject(new Error('db down')) };
    const users = new CachedSessionCutoffUserStore(failing, cache, quiet);
    await expect(users.replacePassword({ verified, newPassword: 'brand-new-password-9', requestId: null })).rejects.toThrow(
      'db down',
    );
    expect(await cache.get(user.id)).toBeUndefined();
  });

  it('replacePassword는 캐시 쓰기가 끝난 뒤에 돌아온다', async () => {
    const { db, verified } = await seedUser();
    const started = Promise.withResolvers<void>();
    const written = Promise.withResolvers<void>();
    const heldWrite: SessionCutoffCache = {
      backend: 'redis',
      get: async () => undefined,
      fill: async () => {},
      set: () => {
        started.resolve();
        return written.promise;
      },
    };
    const users = new CachedSessionCutoffUserStore(db, heldWrite, quiet);
    let returned = false;
    const replacing = users.replacePassword({ verified, newPassword: 'brand-new-password-9', requestId: null }).then(() => {
      returned = true;
    });

    await started.promise;
    await Bun.sleep(0);
    expect(returned).toBe(false);
    written.resolve();
    await replacing;
    expect(returned).toBe(true);
  });

  it('replacePassword 뒤 캐시 쓰기가 실패해도 저장한 값을 돌려주고, DB 최신 값으로 재시도한다', async () => {
    const { db, user, verified } = await seedUser();
    const retried = Promise.withResolvers<SessionCutoff>();
    let writes = 0;
    const failsOnce: SessionCutoffCache = {
      backend: 'redis',
      get: async () => undefined,
      fill: async () => {},
      set: async (_id, value) => {
        writes += 1;
        if (writes === 1) throw new Error('redis down');
        retried.resolve(value);
      },
    };
    const { lines, logger } = recordingLogger();
    const users = new CachedSessionCutoffUserStore(db, failsOnce, { logger, writeRetryDelaysMs: [5] });

    const replaced = await users.replacePassword({ verified, newPassword: 'brand-new-password-9', requestId: null });

    const cutoff = await db.getSessionCutoff(user.id);
    expect(cutoff).toEqual({ exists: true, validAfterSeconds: replaced?.validAfterSeconds ?? null });
    expect(cutoff.validAfterSeconds).not.toBeNull();
    expect(await retried.promise).toEqual(cutoff);
    expect(lines.map((line) => line.message)).toEqual(['session_cutoff_cache_write_failed']);
  });
});

describe.skipIf(!redisTestUrl)('CachedSessionCutoffUserStore — Redis (통합 — Redis 필요)', () => {
  it('캐시 적중이면 DB 조회 0회, 키는 svs:{userId}이고 TTL은 설정값 이하', async () => {
    const redis = await testRedis();
    const { db, user } = await seedUser();
    const { store, reads } = countingStore(db);
    const users = new CachedSessionCutoffUserStore(store, new RedisSessionCutoffCache(redis, TTL_MS), quiet);

    await users.getSessionCutoff(user.id);
    await users.getSessionCutoff(user.id);
    await users.getSessionCutoff(user.id);
    expect(reads()).toBe(1);
    const ttl = Number(await redis.send('PTTL', [`${SESSION_CUTOFF_KEY_PREFIX}${user.id}`]));
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(TTL_MS);
  });

  it('한 인스턴스의 변경 직후 다른 인스턴스에서도 옛 토큰이 401이다', async () => {
    const redis = await testRedis();
    const { db, user } = await seedUser();
    const instanceA = new CachedSessionCutoffUserStore(db, new RedisSessionCutoffCache(redis, TTL_MS), quiet);
    const { store: dbOfB, reads: readsOfB } = countingStore(db);
    const instanceB = new CachedSessionCutoffUserStore(dbOfB, new RedisSessionCutoffCache(redis, TTL_MS), quiet);
    const refreshTokens = new InMemoryRefreshTokenStore({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const accessTokens = createAccessTokenService({ secret: SECRET, previousSecret: null, ttlMs: 120_000 });
    const issued = await refreshTokens.issue(user.id);
    const token = await accessTokens.sign({ userId: user.id, sessionId: issued.sessionId });
    const onB = () => checkSession({ token, accessTokens, refreshTokens, users: instanceB, warnThrottled, retryWindow });

    expect(await onB()).toHaveProperty('status', 'live');
    expect(await onB()).toHaveProperty('status', 'live');
    expect(readsOfB()).toBe(1);

    await instanceA.setSessionsValidAfter({
      userId: user.id,
      validAfterSeconds: Math.floor(Date.now() / 1000) + 1,
      event: 'auth_logout_all',
      requestId: null,
    });
    expect(await onB()).toHaveProperty('status', 'rejected');
    expect(readsOfB()).toBe(1); // DB가 아니라 Redis에서 새 값을 읽었다
  });

  it('한 인스턴스의 비밀번호 교체 직후 다른 인스턴스에서도 옛 토큰이 401이다', async () => {
    const redis = await testRedis();
    const { db, user, verified } = await seedUser();
    const instanceA = new CachedSessionCutoffUserStore(db, new RedisSessionCutoffCache(redis, TTL_MS), quiet);
    const { store: dbOfB, reads: readsOfB } = countingStore(db);
    const instanceB = new CachedSessionCutoffUserStore(dbOfB, new RedisSessionCutoffCache(redis, TTL_MS), quiet);
    const refreshTokens = new InMemoryRefreshTokenStore({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const accessTokens = createAccessTokenService({ secret: SECRET, previousSecret: null, ttlMs: 120_000 });
    const issued = await refreshTokens.issue(user.id);
    const start = Date.now();
    try {
      setSystemTime(new Date(start));
      const token = await accessTokens.sign({ userId: user.id, sessionId: issued.sessionId });
      const onB = () => checkSession({ token, accessTokens, refreshTokens, users: instanceB, warnThrottled, retryWindow });
      expect(await onB()).toHaveProperty('status', 'live');
      expect(readsOfB()).toBe(1);

      setSystemTime(new Date(start + 1_000));
      await instanceA.replacePassword({ verified, newPassword: 'brand-new-password-9', requestId: null });
      expect(await onB()).toHaveProperty('status', 'rejected');
      expect(readsOfB()).toBe(1);
    } finally {
      setSystemTime();
    }
  });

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

  it('타임아웃난 읽기는 DB로 폴백하고, DB도 실패하면 예외가 올라간다', async () => {
    const { db, user } = await seedUser();
    const hanging = new RedisSessionCutoffCache({ send: () => new Promise<never>(() => {}) }, TTL_MS, 20);
    const { lines, logger } = recordingLogger();
    const users = new CachedSessionCutoffUserStore(db, hanging, { logger });
    expect(await users.getSessionCutoff(user.id)).toEqual(NONE);
    expect(lines.some((line) => line.message === 'session_cutoff_cache_error')).toBe(true);

    const failingDb = countingStore(db).store;
    failingDb.getSessionCutoff = () => Promise.reject(new Error('db down'));
    const users2 = new CachedSessionCutoffUserStore(failingDb, hanging, quiet);
    await expect(users2.getSessionCutoff(user.id)).rejects.toThrow('db down');
  });
});

cacheContract('RedisSessionCutoffCache', async () => new RedisSessionCutoffCache(await testRedis(), TTL_MS), {
  skip: !redisTestUrl,
});
