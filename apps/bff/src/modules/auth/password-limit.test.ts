import { describe, expect, it } from 'bun:test';
import { InMemoryUserStore } from '@bff/modules/auth/adapters/memory';
import type { PasswordHasher } from '@bff/modules/auth/password';
import { createBoundedPasswordHasher, unboundedPasswordHasher } from '@bff/modules/auth/password';
import { DOMAIN_ERROR_CODES, DomainError } from '@bff/platform/errors';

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

describe('createBoundedPasswordHasher — 저장소 경로 (T052 C)', () => {
  it('포화 시 재확인(verifyPasswordById)·교체(updatePassword)·로그인 검증 모두 SERVER_BUSY, 풀리면 정상', async () => {
    const held = holdable();
    const rejected: string[] = [];
    const hasher = createBoundedPasswordHasher({
      concurrency: 1,
      queueLimit: 1,
      inner: held.hasher,
      onRejected: (reason) => rejected.push(reason),
    });
    const users = new InMemoryUserStore(hasher);
    const user = await users.create({ email: 'limit@tooday.app', password: 'correct-horse-battery', name: '테스터' });

    held.arm();
    const occupying = users.verifyCredentials({ email: 'limit@tooday.app', password: 'correct-horse-battery' }); // 실행 1
    const queued = users.verifyPasswordById({ userId: user.id, password: 'wrong' }); // 대기 1
    await Bun.sleep(0);

    const busy = new DomainError(DOMAIN_ERROR_CODES.SERVER_BUSY);
    await expect(users.verifyPasswordById({ userId: user.id, password: 'correct-horse-battery' })).rejects.toMatchObject(busy);
    await expect(users.updatePassword({ userId: user.id, newPassword: 'another-password-123' })).rejects.toMatchObject(busy);
    await expect(users.verifyCredentials({ email: 'nobody@tooday.app', password: 'x' })).rejects.toMatchObject(busy);
    expect(rejected).toEqual(['queue_full', 'queue_full', 'queue_full']);

    held.release();
    expect(await occupying).toMatchObject({ id: user.id });
    expect(await queued).toBe(false);
    expect(await users.verifyPasswordById({ userId: user.id, password: 'correct-horse-battery' })).toBe(true);
  });
});
