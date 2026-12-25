import { describe, expect, it, setSystemTime } from 'bun:test';
import { IMPLEMENTATIONS, INPUT, LONG } from '#bff/modules/auth/adapters/stores.fixture';
import { DUMMY_PASSWORD_HASH, type PasswordHasher } from '#bff/modules/auth/password';
import type { UserStore, VerifiedPassword } from '#bff/modules/auth/ports';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

const SIGNUP_KEY = crypto.randomUUID();
const OTHER_SIGNUP_KEY = crypto.randomUUID();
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

describe.each(IMPLEMENTATIONS)('스토어 포트 계약 — $name', ({ make }) => {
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

  describe('계정 보호 (T051 D)', () => {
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

      await expect(users.replacePassword({ verified, newPassword: NEW_PASSWORD, requestId: null })).rejects.toThrow('hash down');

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
