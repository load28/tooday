import { describe, expect, it, setSystemTime } from 'bun:test';
import { InMemoryRefreshTokenStore, InMemoryUserStore } from '#bff/modules/auth/adapters/memory';
import { describeRefreshKeyContract } from '#bff/modules/auth/adapters/refresh-key-contract';
import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { DUMMY_PASSWORD_HASH, type PasswordHasher } from '#bff/modules/auth/password';
import type { RefreshTokenStore, UserStore, VerifiedPassword } from '#bff/modules/auth/ports';
import type { AuditEvent } from '#bff/platform/db/audit';
import { createPostgresDatabase } from '#bff/platform/db/postgres';
import { pgAppTestUrl, storedAuditEvents, testDatabase } from '#bff/platform/db/testing';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { silentLogger } from '#bff/platform/testing';

interface Stores {
  users: UserStore;
  refreshTokens: RefreshTokenStore;
  auditEvents: () => Promise<AuditEvent[]>;
}

interface Implementation {
  name: string;
  make: (options: {
    idleTtlMs: number;
    absoluteTtlMs: number;
    reuseGraceMs?: number;
    hasher?: PasswordHasher;
  }) => Promise<Stores>;
}

const IMPLEMENTATIONS: Implementation[] = [
  {
    name: 'memory',
    make: async ({ idleTtlMs, absoluteTtlMs, reuseGraceMs = 0, hasher }) => {
      const users = new InMemoryUserStore(hasher);
      return {
        users,
        refreshTokens: new InMemoryRefreshTokenStore({ idleTtlMs, absoluteTtlMs, reuseGraceMs }),
        auditEvents: async () => users.auditEvents,
      };
    },
  },
  {
    name: 'sql(postgres)',
    make: async ({ idleTtlMs, absoluteTtlMs, reuseGraceMs = 0, hasher }) => {
      const db = await testDatabase();
      return {
        users: new SqlUserStore(db, hasher),
        refreshTokens: new SqlRefreshTokenStore({ db, idleTtlMs, absoluteTtlMs, reuseGraceMs }),
        auditEvents: storedAuditEvents,
      };
    },
  },
];

const INPUT = { email: 'store@tooday.app', password: 'password123', name: '스토어', requestId: 'req-signup' };
const SIGNUP_KEY = crypto.randomUUID();
const OTHER_SIGNUP_KEY = crypto.randomUUID();
const LONG = { idleTtlMs: 60_000, absoluteTtlMs: 120_000, reuseGraceMs: 0 };
const NEW_PASSWORD = 'new-password-1';
const THIRD_PASSWORD = 'new-password-2';
const MISSING_ID = '00000000-0000-7000-8000-0000000000ff';

function hookedHasher() {
  const hook: { onHash: () => unknown; onVerify: () => unknown } = { onHash: () => {}, onVerify: () => {} };
  const hasher: PasswordHasher = {
    hash: async (password) => {
      await hook.onHash();
      return `plain:${password}:${crypto.randomUUID()}`;
    },
    verify: async (password, hash) => {
      await hook.onVerify();
      return hash.startsWith(`plain:${password}:`);
    },
  };
  return { hook, hasher };
}

async function verifiedPassword(users: UserStore, userId: string, password = INPUT.password): Promise<VerifiedPassword> {
  const verified = await users.verifyPasswordById({ userId, password });
  if (!verified) throw new Error('비밀번호 확인이 실패했다');
  return verified;
}

async function replaced(users: UserStore, verified: VerifiedPassword, newPassword: string) {
  const result = await users.replacePassword({ verified, newPassword, requestId: null });
  if (!result) throw new Error('비밀번호 교체가 거절됐다');
  return result;
}

for (const { name, make } of IMPLEMENTATIONS) {
  describe(`스토어 포트 계약 — ${name}`, () => {
    it('유저를 생성한다 (이메일은 정규화)', async () => {
      const { users } = await make(LONG);
      const created = await users.create({ ...INPUT, email: ' Store@Tooday.App ' });
      expect(created.email).toBe('store@tooday.app');
    });

    it('중복 이메일이면 DomainError(EMAIL_TAKEN)를 던진다', async () => {
      const { users } = await make(LONG);
      await users.create(INPUT);
      await expect(users.create(INPUT)).rejects.toMatchObject(new DomainError(DOMAIN_ERROR_CODES.EMAIL_TAKEN));
    });

    it('대소문자·앞뒤 공백만 다른 이메일도 중복이다', async () => {
      const { users } = await make(LONG);
      await users.create(INPUT);
      await expect(users.create({ ...INPUT, email: ' Store@Tooday.App ' })).rejects.toMatchObject(
        new DomainError(DOMAIN_ERROR_CODES.EMAIL_TAKEN),
      );
    });

    it('자격 증명 검증도 이메일을 정규화해 찾는다', async () => {
      const { users } = await make(LONG);
      const created = await users.create(INPUT);
      const credentials = await users.verifyCredentials({ email: ' Store@Tooday.App ', password: INPUT.password });
      expect(credentials?.user).toEqual(created);
    });

    it('같은 이메일로 동시에 가입하면 하나만 성공하고 나머지는 EMAIL_TAKEN (T066)', async () => {
      const { users } = await make(LONG);
      const results = await Promise.allSettled([users.create(INPUT), users.create(INPUT), users.create(INPUT)]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      for (const r of results) {
        if (r.status === 'rejected') expect(r.reason).toMatchObject(new DomainError(DOMAIN_ERROR_CODES.EMAIL_TAKEN));
      }
    });

    it('가입 키와 비밀번호가 모두 맞으면 그 계정과 지금의 비밀번호 버전을 돌려준다 (T280)', async () => {
      const { users } = await make(LONG);
      const user = await users.create({ ...INPUT, signupKey: SIGNUP_KEY });
      expect(await users.verifySignup({ ...INPUT, email: ' Store@Tooday.App ', signupKey: SIGNUP_KEY })).toEqual({
        user,
        verified: await verifiedPassword(users, user.id),
      });
    });

    it.each([
      { name: '키가 없다', stored: SIGNUP_KEY, sent: {} },
      { name: '키가 다르다', stored: SIGNUP_KEY, sent: { signupKey: OTHER_SIGNUP_KEY } },
      { name: '비밀번호가 틀리다', stored: SIGNUP_KEY, sent: { signupKey: SIGNUP_KEY, password: NEW_PASSWORD } },
      { name: '이메일이 다르다', stored: SIGNUP_KEY, sent: { signupKey: SIGNUP_KEY, email: 'other@tooday.app' } },
      { name: '키 없이 만든 계정이다', stored: undefined, sent: { signupKey: SIGNUP_KEY } },
      { name: '키 없이 만든 계정에 키 없이 묻는다', stored: undefined, sent: {} },
    ])('가입을 이어 주지 않는다: $name (T280)', async ({ stored, sent }) => {
      const { users } = await make(LONG);
      await users.create({ ...INPUT, signupKey: stored });
      await users.create({ ...INPUT, email: 'other@tooday.app', signupKey: OTHER_SIGNUP_KEY });
      expect(await users.verifySignup({ ...INPUT, ...sent })).toBeNull();
    });

    it('키가 맞지 않으면 비밀번호를 견주지 않는다 (T280)', async () => {
      const { hook, hasher } = hookedHasher();
      const { users } = await make({ ...LONG, hasher });
      await users.create({ ...INPUT, signupKey: SIGNUP_KEY });
      let verifications = 0;
      hook.onVerify = () => {
        verifications += 1;
      };
      await users.verifySignup(INPUT);
      await users.verifySignup({ ...INPUT, signupKey: OTHER_SIGNUP_KEY });
      expect(verifications).toBe(0);
      await users.verifySignup({ ...INPUT, signupKey: SIGNUP_KEY });
      expect(verifications).toBe(1);
    });

    it('자격 증명을 검증한다', async () => {
      const { users } = await make(LONG);
      const created = await users.create(INPUT);

      expect(await users.verifyCredentials({ email: INPUT.email, password: INPUT.password })).toEqual({
        user: created,
        verified: await verifiedPassword(users, created.id),
      });
      expect(await users.verifyCredentials({ email: INPUT.email, password: 'wrong-password' })).toBeNull();
      expect(await users.verifyCredentials({ email: 'nobody@tooday.app', password: INPUT.password })).toBeNull();
    });

    it('없는 이메일은 더미 해시를, 틀린 비밀번호는 저장된 해시를 한 번씩 검증한다', async () => {
      const calls: string[][] = [];
      const { users } = await make({
        ...LONG,
        hasher: {
          hash: async (password) => {
            calls.push(['hash', password]);
            return 'stored-hash';
          },
          verify: async (password, hash) => {
            calls.push(['verify', password, hash]);
            return password === INPUT.password;
          },
        },
      });
      await users.create(INPUT);

      expect(await users.verifyCredentials({ email: 'nobody@tooday.app', password: INPUT.password })).toBeNull();
      expect(await users.verifyCredentials({ email: INPUT.email, password: 'wrong-password' })).toBeNull();
      expect(calls).toEqual([
        ['hash', INPUT.password],
        ['verify', INPUT.password, DUMMY_PASSWORD_HASH],
        ['verify', 'wrong-password', 'stored-hash'],
      ]);
    });

    it('비밀번호 검증이 오류로 끝나면 있는 이메일과 없는 이메일이 같은 오류로 끝난다', async () => {
      const busy = new DomainError(DOMAIN_ERROR_CODES.SERVER_BUSY);
      const { users } = await make({
        ...LONG,
        hasher: { hash: async () => 'stored-hash', verify: () => Promise.reject(busy) },
      });
      await users.create(INPUT);

      for (const email of [INPUT.email, 'nobody@tooday.app']) {
        await expect(users.verifyCredentials({ email, password: INPUT.password })).rejects.toBe(busy);
      }
    });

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
      expect(await refreshTokens.rotate(expired.token)).toBeNull(); // 회전이 만료 행 하나를 지운다

      expect(await refreshTokens.deleteExpired(10)).toBe(1);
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

      it('verifyPasswordById·replacePassword — 새 비밀번호만 통과한다', async () => {
        const { users } = await make(LONG);
        const user = await users.create(INPUT);
        const verified = await users.verifyPasswordById({ userId: user.id, password: INPUT.password });
        expect(verified).toEqual({ userId: user.id, version: expect.stringMatching(/^[0-9a-f]{64}$/) });
        expect(await users.verifyPasswordById({ userId: user.id, password: 'wrong-password' })).toBeNull();
        expect(await users.verifyPasswordById({ userId: MISSING_ID, password: INPUT.password })).toBeNull();

        await replaced(users, await verifiedPassword(users, user.id), NEW_PASSWORD);
        expect(await users.verifyPasswordById({ userId: user.id, password: NEW_PASSWORD })).not.toBeNull();
        expect(await users.verifyCredentials({ email: INPUT.email, password: INPUT.password })).toBeNull();
      });

      it('replacePassword는 그 사용자의 비밀번호와 무효화 시각을 바꾸고, 저장한 시각을 돌려준다', async () => {
        const { users } = await make(LONG);
        const me = await users.create(INPUT);
        const other = await users.create({ ...INPUT, email: 'other@tooday.app' });

        const { verified, validAfterSeconds } = await replaced(users, await verifiedPassword(users, me.id), NEW_PASSWORD);

        expect(verified).toEqual(await verifiedPassword(users, me.id, NEW_PASSWORD));
        expect(validAfterSeconds).toEqual(expect.any(Number));
        expect(await users.getSessionCutoff(me.id)).toEqual({ exists: true, validAfterSeconds });
        expect(await users.verifyPasswordById({ userId: other.id, password: INPUT.password })).not.toBeNull();
        expect(await users.getSessionCutoff(other.id)).toEqual({ exists: true, validAfterSeconds: null });
      });

      it('비밀번호를 바꾸면 그 사용자의 가입 키만 지워져, 새 비밀번호로도 견주지 않고 거절한다 (T280)', async () => {
        const { hook, hasher } = hookedHasher();
        const { users } = await make({ ...LONG, hasher });
        const me = { ...INPUT, signupKey: SIGNUP_KEY };
        const other = { ...INPUT, email: 'other@tooday.app', signupKey: OTHER_SIGNUP_KEY };
        const { id } = await users.create(me);
        await users.create(other);
        await replaced(users, await verifiedPassword(users, id), NEW_PASSWORD);
        let verifications = 0;
        hook.onVerify = () => {
          verifications += 1;
        };

        expect(await users.verifySignup(me)).toBeNull();
        expect(await users.verifySignup({ ...me, password: NEW_PASSWORD })).toBeNull();
        expect(verifications).toBe(0);
        expect(await users.verifySignup(other)).not.toBeNull();
      });

      it('비밀번호 변경이 거절되거나 무효화 시각만 바뀌면 가입 키는 그대로다 (T280)', async () => {
        const { users } = await make(LONG);
        const input = { ...INPUT, signupKey: SIGNUP_KEY };
        const { id } = await users.create(input);
        const stale = { userId: id, version: 'stale' };
        expect(await users.replacePassword({ verified: stale, newPassword: NEW_PASSWORD, requestId: null })).toBeNull();
        await users.setSessionsValidAfter({ userId: id, validAfterSeconds: 1, event: 'auth_logout_all', requestId: null });
        expect(await users.verifySignup(input)).not.toBeNull();
      });

      it('replacePassword의 무효화 시각은 해시가 끝난 뒤의 앱 시각을 초 단위로 내린 값이다', async () => {
        const { hook, hasher } = hookedHasher();
        const { users } = await make({ ...LONG, hasher });
        const user = await users.create(INPUT);
        const verified = await verifiedPassword(users, user.id);
        const start = Date.UTC(2026, 10, 16, 0, 0, 0, 900);
        hook.onHash = () => setSystemTime(new Date(start + 5_000));
        try {
          setSystemTime(new Date(start));
          const { validAfterSeconds } = await replaced(users, verified, NEW_PASSWORD);
          expect(validAfterSeconds).toBe(Date.UTC(2026, 10, 16, 0, 0, 5) / 1000);
          expect(await users.getSessionCutoff(user.id)).toEqual({ exists: true, validAfterSeconds });
        } finally {
          setSystemTime();
        }
      });

      it('replacePassword에서 해시가 실패하면 비밀번호와 무효화 시각이 모두 그대로다', async () => {
        const { hook, hasher } = hookedHasher();
        const { users } = await make({ ...LONG, hasher });
        const user = await users.create(INPUT);
        const verified = await verifiedPassword(users, user.id);
        hook.onHash = () => Promise.reject(new Error('hash down'));

        await expect(users.replacePassword({ verified, newPassword: NEW_PASSWORD, requestId: null })).rejects.toThrow(
          'hash down',
        );

        expect(await users.isPasswordCurrent(verified)).toBe(true);
        expect(await users.getSessionCutoff(user.id)).toEqual({ exists: true, validAfterSeconds: null });
      });

      it('비밀번호를 바꾸면 앞선 확인 결과로는 바꾸거나 지울 수 없고, 돌려준 확인 결과로는 할 수 있다', async () => {
        const { users } = await make(LONG);
        const user = await users.create(INPUT);
        const old = await verifiedPassword(users, user.id);
        expect(await users.isPasswordCurrent(old)).toBe(true);

        const { verified, validAfterSeconds } = await replaced(users, old, NEW_PASSWORD);

        expect(await users.isPasswordCurrent(old)).toBe(false);
        expect(await users.replacePassword({ verified: old, newPassword: THIRD_PASSWORD, requestId: null })).toBeNull();
        expect(await users.deleteAccount({ verified: old, requestId: null })).toBe(false);
        expect(await users.isPasswordCurrent(verified)).toBe(true);
        expect(await users.verifyPasswordById({ userId: user.id, password: NEW_PASSWORD })).toEqual(verified);
        expect(await users.getSessionCutoff(user.id)).toEqual({ exists: true, validAfterSeconds });
        expect(await users.deleteAccount({ verified, requestId: null })).toBe(true);
      });

      it('비밀번호를 확인하는 동안 바뀌면, 확인 결과는 확인한 옛 비밀번호의 것이라 더는 유효하지 않다', async () => {
        const { hook, hasher } = hookedHasher();
        const { users } = await make({ ...LONG, hasher });
        const user = await users.create(INPUT);
        const changeDuringNextVerify = (current: VerifiedPassword, newPassword: string) => {
          hook.onVerify = async () => {
            hook.onVerify = () => {};
            await replaced(users, current, newPassword);
          };
        };

        changeDuringNextVerify(await verifiedPassword(users, user.id), NEW_PASSWORD);
        const byId = await verifiedPassword(users, user.id);
        expect(await users.isPasswordCurrent(byId)).toBe(false);

        changeDuringNextVerify(await verifiedPassword(users, user.id, NEW_PASSWORD), THIRD_PASSWORD);
        const byEmail = await users.verifyCredentials({ email: INPUT.email, password: NEW_PASSWORD });
        if (!byEmail) throw new Error('자격 증명 확인이 실패했다');
        expect(byEmail.user).toEqual(user);
        expect(await users.isPasswordCurrent(byEmail.verified)).toBe(false);
      });

      it('replacePassword가 해시하는 동안 다른 변경이 끝나면 null이고, 먼저 끝난 비밀번호와 무효화 시각이 그대로다', async () => {
        const { hook, hasher } = hookedHasher();
        const { users } = await make({ ...LONG, hasher });
        const user = await users.create(INPUT);
        const verified = await verifiedPassword(users, user.id);
        const start = Date.UTC(2026, 10, 16);
        hook.onHash = async () => {
          hook.onHash = () => {};
          await replaced(users, verified, NEW_PASSWORD);
          setSystemTime(new Date(start + 5_000));
        };
        try {
          setSystemTime(new Date(start));
          expect(await users.replacePassword({ verified, newPassword: THIRD_PASSWORD, requestId: null })).toBeNull();
        } finally {
          setSystemTime();
        }

        expect(await users.verifyPasswordById({ userId: user.id, password: NEW_PASSWORD })).not.toBeNull();
        expect(await users.verifyPasswordById({ userId: user.id, password: THIRD_PASSWORD })).toBeNull();
        expect(await users.getSessionCutoff(user.id)).toEqual({ exists: true, validAfterSeconds: start / 1000 });
      });

      it('사용자가 없거나 해시하는 동안 지워졌으면 아무것도 바꾸지 않고 null·false를 돌려준다', async () => {
        const { hook, hasher } = hookedHasher();
        const { users } = await make({ ...LONG, hasher });
        const user = await users.create(INPUT);
        const verified = await verifiedPassword(users, user.id);
        const missing = { ...verified, userId: MISSING_ID };

        expect(await users.isPasswordCurrent(missing)).toBe(false);
        expect(await users.replacePassword({ verified: missing, newPassword: NEW_PASSWORD, requestId: null })).toBeNull();
        expect(await users.deleteAccount({ verified: missing, requestId: null })).toBe(false);
        expect(await users.isPasswordCurrent(verified)).toBe(true);
        hook.onHash = () => users.deleteAccount({ verified, requestId: null });
        expect(await users.replacePassword({ verified, newPassword: NEW_PASSWORD, requestId: null })).toBeNull();
        expect(await users.isPasswordCurrent(verified)).toBe(false);
      });

      it('같은 비밀번호를 쓰는 다른 사용자의 확인 결과로는 바꾸거나 지울 수 없다', async () => {
        const { users } = await make(LONG);
        const me = await users.create(INPUT);
        const other = await users.create({ ...INPUT, email: 'other@tooday.app' });
        const mine = await verifiedPassword(users, me.id);
        const forged = { userId: other.id, version: mine.version };

        expect(mine.version).not.toBe((await verifiedPassword(users, other.id)).version);
        expect(await users.isPasswordCurrent(forged)).toBe(false);
        expect(await users.replacePassword({ verified: forged, newPassword: NEW_PASSWORD, requestId: null })).toBeNull();
        expect(await users.deleteAccount({ verified: forged, requestId: null })).toBe(false);
        expect(await users.verifyPasswordById({ userId: other.id, password: INPUT.password })).not.toBeNull();
      });

      it('비밀번호를 바꿨다가 처음 비밀번호로 되돌려도 처음 확인 결과는 유효하지 않다', async () => {
        const { users } = await make(LONG);
        const user = await users.create(INPUT);
        const first = await verifiedPassword(users, user.id);

        const second = await replaced(users, first, NEW_PASSWORD);
        const third = await replaced(users, second.verified, INPUT.password);

        expect(await users.isPasswordCurrent(first)).toBe(false);
        expect(await users.isPasswordCurrent(third.verified)).toBe(true);
      });

      it('deleteAccount는 사용자를 지우고 같은 이메일로 다시 가입할 수 있다', async () => {
        const { users } = await make(LONG);
        const user = await users.create(INPUT);
        const verified = await verifiedPassword(users, user.id);
        expect(await users.deleteAccount({ verified, requestId: null })).toBe(true);
        expect(await users.deleteAccount({ verified, requestId: null })).toBe(false);
        expect(await users.verifyCredentials({ email: INPUT.email, password: INPUT.password })).toBeNull();
        expect((await users.create(INPUT)).email).toBe(INPUT.email);
      });

      it('sessions_valid_after를 초 단위로 저장·조회하고, 회전해도 sessionCreatedAt은 유지된다 (v1.7)', async () => {
        const { users, refreshTokens } = await make(LONG);
        const user = await users.create(INPUT);
        expect(await users.getSessionCutoff(user.id)).toEqual({ exists: true, validAfterSeconds: null });
        expect(await users.getSessionCutoff(MISSING_ID)).toEqual({
          exists: false,
          validAfterSeconds: null,
        });
        await users.setSessionsValidAfter({
          userId: user.id,
          validAfterSeconds: 1_700_000_000,
          event: 'auth_logout_all',
          requestId: null,
        });
        expect(await users.getSessionCutoff(user.id)).toEqual({ exists: true, validAfterSeconds: 1_700_000_000 });

        const issued = await refreshTokens.issue(user.id);
        const rotated = await refreshTokens.rotate(issued.token);
        expect(rotated?.sessionCreatedAt).toBe(issued.sessionCreatedAt);
      });

      it('users를 바꾼 쓰기마다 감사 기록이 하나씩 남고, 계정을 지운 뒤에도 그대로다', async () => {
        const { users, auditEvents } = await make(LONG);
        const { id: userId } = await users.create(INPUT);
        const cutoffEvents = ['auth_logout_all', 'auth_sessions_revoked_by_operator', 'auth_account_delete_started'] as const;
        for (const event of cutoffEvents) {
          await users.setSessionsValidAfter({ userId, validAfterSeconds: 1_700_000_000, event, requestId: `req-${event}` });
        }
        const old = await verifiedPassword(users, userId);
        const changed = await users.replacePassword({ verified: old, newPassword: NEW_PASSWORD, requestId: 'req-change' });
        if (!changed) throw new Error('비밀번호 교체가 거절됐다');
        expect(await users.deleteAccount({ verified: changed.verified, requestId: null })).toBe(true);

        expect(await auditEvents()).toEqual([
          { event: 'auth_signup', userId, requestId: 'req-signup' },
          ...cutoffEvents.map((event) => ({ event, userId, requestId: `req-${event}` })),
          { event: 'auth_password_changed', userId, requestId: 'req-change' },
          { event: 'auth_account_deleted', userId, requestId: null },
        ]);
      });

      it('users를 바꾸지 않은 쓰기는 감사 기록을 남기지 않는다', async () => {
        const { users, auditEvents } = await make(LONG);
        const signups = await Promise.allSettled([users.create(INPUT), users.create(INPUT), users.create(INPUT)]);
        expect(signups.filter((signup) => signup.status === 'fulfilled')).toHaveLength(1);
        await expect(users.create(INPUT)).rejects.toMatchObject(new DomainError(DOMAIN_ERROR_CODES.EMAIL_TAKEN));
        const [signedUp, ...rest] = await auditEvents();
        expect(signedUp).toMatchObject({ event: 'auth_signup', requestId: 'req-signup' });
        expect(rest).toEqual([]);

        const stale = { userId: signedUp?.userId ?? '', version: 'stale' };
        const missing = { userId: MISSING_ID, version: 'stale' };
        for (const verified of [stale, missing]) {
          expect(await users.replacePassword({ verified, newPassword: NEW_PASSWORD, requestId: null })).toBeNull();
          expect(await users.deleteAccount({ verified, requestId: null })).toBe(false);
        }
        await users.setSessionsValidAfter({
          userId: MISSING_ID,
          validAfterSeconds: 1_700_000_000,
          event: 'auth_logout_all',
          requestId: null,
        });

        expect(await auditEvents()).toEqual([{ event: 'auth_signup', userId: signedUp?.userId ?? '', requestId: 'req-signup' }]);
      });
    });
  });
}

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
