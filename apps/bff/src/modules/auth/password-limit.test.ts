import { describe, expect, it, setSystemTime, spyOn } from 'bun:test';
import { CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, TRPC_ENDPOINT } from '@tooday/shared';
import { InMemoryUserStore } from '#bff/modules/auth/adapters/memory';
import type { PasswordHasher } from '#bff/modules/auth/password';
import { createBoundedPasswordHasher, DUMMY_PASSWORD_HASH, unboundedPasswordHasher } from '#bff/modules/auth/password';
import { testConfig } from '#bff/platform/config/testing';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { recordingLogger, rejectionOf } from '#bff/platform/testing';
import { memoryStores, testApp } from '#bff/testing';

/** arm() 뒤 첫 호출을 release()까지 붙잡는 해시 — 슬롯을 점유해 포화 상태를 만든다 */
function holdable(): { hasher: PasswordHasher; arm: () => void; release: () => void } {
  let armed = false;
  let release = () => {};
  const maybeHold = async <T>(run: () => Promise<T>): Promise<T> => {
    if (armed) {
      armed = false;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    return run();
  };
  return {
    hasher: {
      hash: (password) => maybeHold(() => unboundedPasswordHasher.hash(password)),
      verify: (password, hash) => maybeHold(() => unboundedPasswordHasher.verify(password, hash)),
    },
    arm: () => {
      armed = true;
    },
    release: () => release(),
  };
}

const busy = new DomainError(DOMAIN_ERROR_CODES.SERVER_BUSY);

describe('createBoundedPasswordHasher — 저장소 경로 (T052 C)', () => {
  it('포화 시 재확인(verifyPasswordById)·교체(replacePassword)·로그인 검증 모두 SERVER_BUSY, 풀리면 정상', async () => {
    const held = holdable();
    const { lines, logger } = recordingLogger();
    const hasher = createBoundedPasswordHasher(
      { passwordHash: { concurrency: 1, queueLimit: 1 } },
      { inner: held.hasher, logger },
    );
    const users = new InMemoryUserStore(hasher);
    const user = await users.create({
      email: 'limit@tooday.app',
      password: 'correct-horse-battery',
      name: '테스터',
      requestId: null,
    });
    const verified = await users.verifyPasswordById({ userId: user.id, password: 'correct-horse-battery' });
    if (!verified) throw new Error('비밀번호 확인이 실패했다');

    held.arm();
    const occupying = users.verifyCredentials({ email: 'limit@tooday.app', password: 'correct-horse-battery' }); // 실행 1
    const queued = users.verifyPasswordById({ userId: user.id, password: 'wrong' }); // 대기 1
    await Bun.sleep(0);

    await expect(users.verifyPasswordById({ userId: user.id, password: 'correct-horse-battery' })).rejects.toMatchObject(busy);
    await expect(users.replacePassword({ verified, newPassword: 'another-password-123', requestId: null })).rejects.toMatchObject(
      busy,
    );
    await expect(users.verifyCredentials({ email: 'nobody@tooday.app', password: 'x' })).rejects.toMatchObject(busy);
    expect(lines).toEqual([{ level: 'warn', message: 'password_hash_busy', fields: { reason: 'queue_full', suppressed: 0 } }]);

    held.release();
    expect(await occupying).toEqual({ user, verified });
    expect(await queued).toBeNull();
    expect(await users.verifyPasswordById({ userId: user.id, password: 'correct-horse-battery' })).toEqual(verified);
  });

  it('해시를 기다리다 클라이언트가 끊은 가입도 끝까지 처리한다 (T302)', async () => {
    const held = holdable();
    const hasher = createBoundedPasswordHasher(
      { passwordHash: { concurrency: 1, queueLimit: 1 } },
      { inner: held.hasher, logger: recordingLogger().logger },
    );
    const hashes = spyOn(hasher, 'hash');
    const users = new InMemoryUserStore(hasher);
    const config = testConfig();
    const app = testApp({ config, ...memoryStores(config, users) });
    const signup = async (email: string, signal?: AbortSignal) =>
      app.request(`${TRPC_ENDPOINT}/auth.signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND },
        body: JSON.stringify({ email, password: 'tooday-pass-123', name: '테스터' }),
        signal,
      });
    held.arm();
    const occupying = signup('first@tooday.app');
    while (hashes.mock.calls.length < 1) await Bun.sleep(1);
    const left = new AbortController();
    const abandoned = signup('left@tooday.app', left.signal);
    while (hashes.mock.calls.length < 2) await Bun.sleep(1);
    left.abort();
    held.release();
    expect([(await occupying).status, (await abandoned).status]).toEqual([200, 200]);
    expect(await users.verifyCredentials({ email: 'left@tooday.app', password: 'tooday-pass-123' })).not.toBeNull();
  });
});

describe('createBoundedPasswordHasher — 거절 경고 1분 1회', () => {
  it('1분이 지나면 다시 남기고, 그 사이 건너뛴 거절 수를 suppressed로 싣는다', async () => {
    const held = holdable();
    const { lines, logger } = recordingLogger();
    const hasher = createBoundedPasswordHasher(
      { passwordHash: { concurrency: 1, queueLimit: 1 } },
      { inner: held.hasher, logger },
    );
    held.arm();
    const occupying = hasher.verify('a', DUMMY_PASSWORD_HASH);
    const queued = hasher.verify('b', DUMMY_PASSWORD_HASH);
    await Bun.sleep(0);
    const start = Date.UTC(2026, 11, 16);
    try {
      setSystemTime(new Date(start));
      for (let i = 0; i < 3; i += 1) expect(await rejectionOf(hasher.verify('c', DUMMY_PASSWORD_HASH))).toMatchObject(busy);
      setSystemTime(new Date(start + 60_000));
      expect(await rejectionOf(hasher.verify('d', DUMMY_PASSWORD_HASH))).toMatchObject(busy);
    } finally {
      setSystemTime();
    }
    expect(lines).toEqual([
      { level: 'warn', message: 'password_hash_busy', fields: { reason: 'queue_full', suppressed: 0 } },
      { level: 'warn', message: 'password_hash_busy', fields: { reason: 'queue_full', suppressed: 2 } },
    ]);
    held.release();
    expect(await occupying).toBe(false);
    expect(await queued).toBe(false);
  });

  it('대기 상한 초과(wait_timeout)도 이유를 실어 남기고, 1분 안의 대기열 초과(queue_full)와 창 하나를 같이 쓴다', async () => {
    const held = holdable();
    const { lines, logger } = recordingLogger();
    const hasher = createBoundedPasswordHasher(
      { passwordHash: { concurrency: 1, queueLimit: 1 } },
      { maxWaitMs: 20, inner: held.hasher, logger },
    );
    held.arm();
    const occupying = hasher.verify('a', DUMMY_PASSWORD_HASH);
    expect(await rejectionOf(hasher.verify('b', DUMMY_PASSWORD_HASH))).toMatchObject(busy); // wait_timeout
    const queued = rejectionOf(hasher.verify('c', DUMMY_PASSWORD_HASH));
    await Bun.sleep(0);
    expect(await rejectionOf(hasher.verify('d', DUMMY_PASSWORD_HASH))).toMatchObject(busy); // queue_full
    expect(lines).toEqual([{ level: 'warn', message: 'password_hash_busy', fields: { reason: 'wait_timeout', suppressed: 0 } }]);
    expect(await queued).toMatchObject(busy);
    held.release();
    expect(await occupying).toBe(false);
  });
});
