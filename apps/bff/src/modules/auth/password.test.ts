import { describe, expect, it, spyOn } from 'bun:test';
import { DUMMY_PASSWORD_HASH, verifyPasswordUniformly } from '@bff/modules/auth/password';

describe('verifyPasswordUniformly — 로그인 타이밍 균일화', () => {
  it('사용자가 없어도(hash=null) 더미 해시로 검증을 한 번 수행하고 false', async () => {
    const spy = spyOn(Bun.password, 'verify');
    try {
      expect(await verifyPasswordUniformly('whatever', null)).toBe(false);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]?.[1]).toBe(DUMMY_PASSWORD_HASH);
    } finally {
      spy.mockRestore();
    }
  });

  it('더미 해시는 실제 해시와 같은 argon2id 기본 파라미터다 (비용이 같다)', async () => {
    const real = await Bun.password.hash('password123');
    const params = (h: string) => h.split('$').slice(1, 4).join('$');
    expect(params(DUMMY_PASSWORD_HASH)).toBe(params(real));
  });

  it('사용자가 있으면 실제 해시로 검증한다', async () => {
    const hash = await Bun.password.hash('password123');
    expect(await verifyPasswordUniformly('password123', hash)).toBe(true);
    expect(await verifyPasswordUniformly('wrong-password', hash)).toBe(false);
  });
});
