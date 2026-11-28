import { describe, expect, it } from 'bun:test';
import { ConfigError, loadConfig, productionConfigWarnings } from '@bff/platform/config';

const STRONG_SECRET = 'q'.repeat(32);
const PROD_BASE = {
  NODE_ENV: 'production',
  BFF_JWT_SECRET: STRONG_SECRET,
  BFF_ALLOWED_ORIGINS: 'https://tooday.app,https://www.tooday.app',
  DATABASE_URL: 'postgres://u:p@db.internal:5432/tooday',
  BFF_EMAIL_HASH_SECRET: 'prod-email-hash-secret-at-least-32-bytes',
};

function loadError(env: Record<string, string | undefined>): Error {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof Error) return error;
  }
  throw new Error('loadConfig가 실패해야 하는데 통과했다');
}

describe('loadConfig — 프로덕션 기동 검증', () => {
  it('강한 시크릿 + https origin이면 기동한다', () => {
    const config = loadConfig(PROD_BASE);
    expect(config.isProduction).toBe(true);
    expect(config.cookieSecure).toBe(true);
    expect(config.allowedOrigins).toEqual(['https://tooday.app', 'https://www.tooday.app']);
    expect(config.bodyLimitBytes).toBe(100 * 1024);
  });

  it('DATABASE_URL이 없으면 PGlite로 조용히 뜨지 않고 거부', () => {
    const error = loadError({ ...PROD_BASE, DATABASE_URL: undefined });
    expect(error).toBeInstanceOf(ConfigError);
    expect(error.message).toContain('DATABASE_URL');
  });

  it('시크릿이 없으면 거부', () => {
    expect(loadError({ ...PROD_BASE, BFF_JWT_SECRET: undefined })).toBeInstanceOf(ConfigError);
  });

  it('시크릿이 32바이트 미만이면 거부하고 값은 메시지에 찍지 않는다', () => {
    const weak = 'short-but-secret-value-31-bytes';
    expect(new TextEncoder().encode(weak).byteLength).toBe(31);
    const error = loadError({ ...PROD_BASE, BFF_JWT_SECRET: weak });
    expect(error.message).toContain('BFF_JWT_SECRET');
    expect(error.message).not.toContain(weak);
  });

  it('바이트 기준이다 — 멀티바이트 11자(33바이트)는 통과', () => {
    expect(() => loadConfig({ ...PROD_BASE, BFF_JWT_SECRET: '가'.repeat(11) })).not.toThrow();
  });

  it('개발용 기본 시크릿 재사용은 거부', () => {
    const error = loadError({ ...PROD_BASE, BFF_JWT_SECRET: 'tooday-dev-insecure-jwt-secret-change-me' });
    expect(error.message).toContain('BFF_JWT_SECRET');
  });

  it.each([
    ['미설정(기본값 http://localhost:3000)', undefined],
    ['빈 값', ' , '],
    ['http origin', 'https://tooday.app,http://tooday.app'],
    ['와일드카드', '*'],
    ['와일드카드 서브도메인', 'https://*.tooday.app'],
    ['경로 포함', 'https://tooday.app/app'],
    ['끝 슬래시', 'https://tooday.app/'],
  ])('allowedOrigins가 %s이면 거부', (_label, origins) => {
    const error = loadError({ ...PROD_BASE, BFF_ALLOWED_ORIGINS: origins });
    expect(error).toBeInstanceOf(ConfigError);
    expect(error.message).toContain('BFF_ALLOWED_ORIGINS');
  });

  it('개발에서는 기본 시크릿·http origin을 허용한다', () => {
    const config = loadConfig({ NODE_ENV: 'development' });
    expect(config.isProduction).toBe(false);
    expect(config.allowedOrigins).toEqual(['http://localhost:3000']);
  });
});

describe('loadConfig — 숫자 env', () => {
  it.each([
    'BFF_PORT',
    'BFF_ACCESS_TTL_MS',
    'BFF_REFRESH_IDLE_TTL_MS',
    'BFF_REFRESH_ABSOLUTE_TTL_MS',
    'BFF_PG_POOL_SIZE',
    'BFF_BODY_LIMIT_BYTES',
  ])('%s가 NaN·음수·Infinity면 기동 실패(env 이름만 알린다)', (name) => {
    for (const bad of ['abc', '-1', 'Infinity']) {
      const error = loadError({ [name]: bad });
      expect(error).toBeInstanceOf(ConfigError);
      expect(error.message).toContain(name);
      expect(error.message).not.toContain(bad);
    }
  });

  it.each([
    'BFF_ACCESS_TTL_MS',
    'BFF_REFRESH_IDLE_TTL_MS',
    'BFF_REFRESH_ABSOLUTE_TTL_MS',
    'BFF_PG_POOL_SIZE',
    'BFF_BODY_LIMIT_BYTES',
    'BFF_PG_STATEMENT_TIMEOUT_MS',
    'BFF_PG_IDLE_IN_TX_TIMEOUT_MS',
    'BFF_PG_CONNECT_TIMEOUT_MS',
  ])('%s가 0이면 기동 실패(0이 방어를 끄거나 서비스를 깨는 값)', (name) => {
    for (const bad of ['0', '0.5']) {
      const error = loadError({ [name]: bad });
      expect(error).toBeInstanceOf(ConfigError);
      expect(error.message).toContain(name);
    }
    expect(() => loadConfig({ [name]: '1' })).not.toThrow();
  });

  it('BFF_TRUSTED_PROXY_HOPS·BFF_PORT는 0을 허용한다(0이 의미 있는 값)', () => {
    expect(() => loadConfig({ BFF_TRUSTED_PROXY_HOPS: '0' })).not.toThrow();
    expect(loadConfig({ BFF_PORT: '0' }).port).toBe(0);
  });

  it('비어 있으면 기본값, 0과 양수는 그대로', () => {
    expect(loadConfig({ BFF_PORT: '' }).port).toBe(3002);
    expect(loadConfig({ BFF_PORT: '0' }).port).toBe(0);
    expect(loadConfig({ BFF_BODY_LIMIT_BYTES: '2048' }).bodyLimitBytes).toBe(2048);
  });

  it('DB 풀 타임아웃 기본값은 statement 10s · idle in tx 10s · connect 5s, env로 조정', () => {
    expect(loadConfig({}).pgTimeouts).toEqual({
      statementTimeoutMs: 10_000,
      idleInTransactionTimeoutMs: 10_000,
      connectTimeoutMs: 5_000,
    });
    expect(loadConfig({ BFF_PG_STATEMENT_TIMEOUT_MS: '3000' }).pgTimeouts.statementTimeoutMs).toBe(3000);
  });
});

describe('productionConfigWarnings — 배포 실수 경고(기동은 막지 않음)', () => {
  const codes = (env: Record<string, string | undefined>) => productionConfigWarnings(env).map((w) => w.code);

  it('프록시 홉 0(기본) + REDIS_URL 없음이면 두 경고 모두, 그래도 기동은 된다', () => {
    expect(() => loadConfig(PROD_BASE)).not.toThrow();
    const warnings = productionConfigWarnings(PROD_BASE);
    expect(warnings.map((w) => w.code)).toEqual(['TRUSTED_PROXY_HOPS_ZERO', 'RATE_LIMIT_IN_MEMORY']);
    expect(warnings[0]?.message).toContain('모든 사용자가 같은 IP');
    expect(warnings[1]?.message).toContain('N배');
  });

  it('BFF_TRUSTED_PROXY_HOPS=0을 명시해도 경고', () => {
    expect(codes({ ...PROD_BASE, BFF_TRUSTED_PROXY_HOPS: '0', REDIS_URL: 'redis://r:6379' })).toEqual([
      'TRUSTED_PROXY_HOPS_ZERO',
    ]);
  });

  it('홉 1 이상 + REDIS_URL이면 경고 없음', () => {
    expect(codes({ ...PROD_BASE, BFF_TRUSTED_PROXY_HOPS: '1', REDIS_URL: 'redis://r:6379' })).toEqual([]);
  });

  it('개발·테스트에서는 경고하지 않는다', () => {
    expect(codes({ NODE_ENV: 'development' })).toEqual([]);
    expect(codes({})).toEqual([]);
  });
});
