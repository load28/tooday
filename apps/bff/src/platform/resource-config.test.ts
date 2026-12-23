import { describe, expect, it } from 'bun:test';
import { loadConfig } from '#bff/platform/config';
import { MAX_SESSION_CUTOFF_CACHE_TTL_MS } from '#bff/platform/config/session';
import { ConfigError } from '#bff/platform/config-error';

describe('자원 보호 설정 (T052 C)', () => {
  it('기본값: argon2 동시 4·대기열 64, cutoff 캐시 TTL 30초', () => {
    const config = loadConfig({});
    expect(config.passwordHash).toEqual({ concurrency: 4, queueLimit: 64 });
    expect(config.sessionCutoffCacheTtlMs).toBe(30_000);
    expect(MAX_SESSION_CUTOFF_CACHE_TTL_MS).toBe(30_000);
  });

  it('env로 바꿀 수 있다', () => {
    const config = loadConfig({
      BFF_PASSWORD_HASH_CONCURRENCY: '2',
      BFF_PASSWORD_HASH_QUEUE: '16',
      BFF_SESSION_CUTOFF_CACHE_TTL_MS: '5000',
    });
    expect(config.passwordHash).toEqual({ concurrency: 2, queueLimit: 16 });
    expect(config.sessionCutoffCacheTtlMs).toBe(5_000);
  });

  it('cutoff 캐시 TTL이 30초를 넘으면 기동 실패', () => {
    expect(() => loadConfig({ BFF_SESSION_CUTOFF_CACHE_TTL_MS: '30001' })).toThrow(ConfigError);
  });

  it.each([
    ['BFF_PASSWORD_HASH_CONCURRENCY', '0'],
    ['BFF_PASSWORD_HASH_QUEUE', '0'],
    ['BFF_PASSWORD_HASH_CONCURRENCY', 'abc'],
    ['BFF_SESSION_CUTOFF_CACHE_TTL_MS', '0'],
    ['BFF_SESSION_CUTOFF_CACHE_TTL_MS', '-1'],
  ])('%s=%s는 기동 실패(값은 메시지에 넣지 않는다)', (name, value) => {
    expect(() => loadConfig({ [name]: value })).toThrow(ConfigError);
    try {
      loadConfig({ [name]: value });
    } catch (error) {
      expect((error as Error).message).toContain(name);
      expect((error as Error).message).not.toContain(`=${value}`);
    }
  });
});
