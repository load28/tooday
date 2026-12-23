import { describe, expect, it } from 'bun:test';
import { loadConfig } from '#bff/platform/config';
import { DEV_EMAIL_HASH_SECRET, MIN_SECRET_BYTES } from '#bff/platform/config/secrets';

const PROD = {
  NODE_ENV: 'production',
  BFF_JWT_SECRET: 'test-only-not-a-secret-jwt-secret-32-bytes',
  BFF_ALLOWED_ORIGINS: 'https://tooday.app',
  DATABASE_URL: 'postgres://u:p@db.internal:5432/tooday',
  // T052 B 프로덕션 필수값
  BFF_TRUSTED_PROXY_HOPS: '1',
  REDIS_URL: 'rediss://r.internal:6380',
} as const;

describe('BFF_EMAIL_HASH_SECRET (T051 v1.5)', () => {
  it('개발에서는 미설정이면 고정 기본값을 쓴다', () => {
    const config = loadConfig({ NODE_ENV: 'development' });
    expect(config.emailHashSecret).toBe(DEV_EMAIL_HASH_SECRET);
    expect(config.emailHashSecret).not.toBe(config.jwtSecret);
  });

  it('개발에서는 env 값을 그대로 쓴다', () => {
    const config = loadConfig({ NODE_ENV: 'development', BFF_EMAIL_HASH_SECRET: 'dev-override' });
    expect(config.emailHashSecret).toBe('dev-override');
  });

  it('프로덕션에서 없으면 기동 실패 — 메시지에 env 이름만 있고 값은 없다', () => {
    expect(() => loadConfig({ ...PROD })).toThrow(/BFF_EMAIL_HASH_SECRET/);
    try {
      loadConfig({ ...PROD });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      expect(message).toContain('BFF_EMAIL_HASH_SECRET');
      expect(message).not.toContain(PROD.BFF_JWT_SECRET);
    }
  });

  it('프로덕션에서 개발용 기본값을 쓰면 기동 실패', () => {
    expect(() => loadConfig({ ...PROD, BFF_EMAIL_HASH_SECRET: DEV_EMAIL_HASH_SECRET })).toThrow(/개발용 기본값/);
    try {
      loadConfig({ ...PROD, BFF_EMAIL_HASH_SECRET: DEV_EMAIL_HASH_SECRET });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      expect(message).toContain('BFF_EMAIL_HASH_SECRET');
      expect(message).not.toContain(DEV_EMAIL_HASH_SECRET);
    }
  });

  it(`프로덕션에서 ${MIN_SECRET_BYTES}바이트 미만이면 기동 실패`, () => {
    const short = 'x'.repeat(MIN_SECRET_BYTES - 1);
    expect(() => loadConfig({ ...PROD, BFF_EMAIL_HASH_SECRET: short })).toThrow(/32바이트/);
    try {
      loadConfig({ ...PROD, BFF_EMAIL_HASH_SECRET: short });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      expect(message).not.toContain(short);
    }
  });

  it('프로덕션에서 32바이트 이상이고 개발 기본값이 아니면 통과한다', () => {
    const secret = 'p'.repeat(MIN_SECRET_BYTES);
    const config = loadConfig({ ...PROD, BFF_EMAIL_HASH_SECRET: secret });
    expect(config.emailHashSecret).toBe(secret);
    expect(config.emailHashSecret).not.toBe(config.jwtSecret);
  });
});
