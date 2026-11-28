import { describe, expect, it } from 'bun:test';
import { loadConfig } from '@bff/platform/config';

const STRONG = 'x'.repeat(32);

describe('JWT 키 회전 설정 (T051 D)', () => {
  it('BFF_JWT_SECRET_PREVIOUS가 없으면 null', () => {
    expect(loadConfig({}).jwtSecretPrevious).toBeNull();
  });

  it('개발 환경에서는 그대로 읽는다', () => {
    expect(loadConfig({ BFF_JWT_SECRET_PREVIOUS: 'short' }).jwtSecretPrevious).toBe('short');
  });

  it('프로덕션: 32바이트 이상이면 통과', () => {
    const config = loadConfig({ NODE_ENV: 'production', BFF_JWT_SECRET: STRONG, BFF_JWT_SECRET_PREVIOUS: 'y'.repeat(32) });
    expect(config.jwtSecretPrevious).toBe('y'.repeat(32));
  });

  it('프로덕션: 32바이트 미만이면 기동 실패하고 값은 메시지에 넣지 않는다', () => {
    const run = () =>
      loadConfig({ NODE_ENV: 'production', BFF_JWT_SECRET: STRONG, BFF_JWT_SECRET_PREVIOUS: 'tiny-secret-value' });
    expect(run).toThrow('BFF_JWT_SECRET_PREVIOUS');
    try {
      run();
    } catch (error) {
      expect(String(error)).not.toContain('tiny-secret-value');
    }
  });

  it('프로덕션: dev 기본값은 거부', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        BFF_JWT_SECRET: STRONG,
        BFF_JWT_SECRET_PREVIOUS: 'tooday-dev-insecure-jwt-secret-change-me',
      }),
    ).toThrow('BFF_JWT_SECRET_PREVIOUS');
  });
});
