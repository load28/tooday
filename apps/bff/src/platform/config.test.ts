import { describe, expect, it } from 'bun:test';
import { type BffConfig, loadConfig, productionConfigWarnings } from '#bff/platform/config';
import { DEV_DATABASE_URL, databaseUrlRequiresTls, loadAppLogin, loadDatabaseUrl } from '#bff/platform/config/database';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';
import { redisUrlUsesTls } from '#bff/platform/config/redis';
import { DEV_EMAIL_HASH_SECRET } from '#bff/platform/config/secrets';
import { PRODUCTION_ACCESS_COOKIE, PRODUCTION_REFRESH_COOKIE } from '#bff/platform/config/session';
import { ConfigError } from '#bff/platform/config-error';
import { LOG_FORMAT_INVALID, loadLogFormat, readLogFormat } from '#bff/platform/log-format';
import { NODE_ENV_INVALID } from '#bff/platform/node-env';

const STRONG_SECRET = 'q'.repeat(32);
const PROD_BASE = {
  NODE_ENV: 'production',
  BFF_JWT_SECRET: STRONG_SECRET,
  BFF_ALLOWED_ORIGINS: 'https://tooday.app,https://www.tooday.app',
  DATABASE_URL: 'postgres://u:p@db.internal:5432/tooday?sslmode=verify-full',
  BFF_EMAIL_HASH_SECRET: 'test-only-not-a-secret-email-hash-32b',
  // T052 B: 프로덕션 필수 — 프록시 홉 명시, Redis(다중 인스턴스)
  BFF_TRUSTED_PROXY_HOPS: '1',
  REDIS_URL: 'rediss://r.internal:6380',
};

const DATABASE_URL_REQUIRED = 'DATABASE_URL은 프로덕션에서 필수다 (미설정 시 개발용 로컬 DB로 붙는 것을 막는다).';

function loadError(env: Record<string, string | undefined>): Error {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof Error) return error;
  }
  throw new Error('loadConfig가 실패해야 하는데 통과했다');
}

describe('loadConfig — 프로덕션 시크릿 강도', () => {
  it.each([
    ['BFF_JWT_SECRET', 'tooday-dev-insecure-jwt-secret-change-me'],
    ['BFF_JWT_SECRET_PREVIOUS', 'tooday-dev-insecure-jwt-secret-change-me'],
    ['BFF_EMAIL_HASH_SECRET', DEV_EMAIL_HASH_SECRET],
  ])('%s: 개발용 기본값은 거부, 31바이트는 거부, 32바이트는 통과', (name, devDefault) => {
    expect(loadError({ ...PROD_BASE, [name]: devDefault }).message).toBe(`${name}에 개발용 기본값을 쓸 수 없다.`);
    expect(loadError({ ...PROD_BASE, [name]: 'w'.repeat(31) }).message).toBe(`${name}는 32바이트 이상이어야 한다.`);
    expect(() => loadConfig({ ...PROD_BASE, [name]: 'w'.repeat(32) })).not.toThrow();
  });
});

describe('loadConfig — 프로덕션 기동 검증', () => {
  it('강한 시크릿 + https origin이면 기동한다', () => {
    const config = loadConfig(PROD_BASE);
    expect(config.isProduction).toBe(true);
    expect(config.cookieSecure).toBe(true);
    expect(config.allowedOrigins).toEqual(['https://tooday.app', 'https://www.tooday.app']);
    expect(config.bodyLimitBytes).toBe(100 * 1024);
  });

  it.each([
    ['미설정', undefined],
    ['빈 값', ''],
    ['공백', '   '],
    ['탭·줄바꿈', '\t\n'],
  ])('DATABASE_URL이 %s이면 개발용 로컬 DB로 조용히 붙지 않고 거부', (_label, value) => {
    const error = loadError({ ...PROD_BASE, DATABASE_URL: value });
    expect(error).toBeInstanceOf(ConfigError);
    expect(error.message).toBe(DATABASE_URL_REQUIRED);
  });

  it('BFF_REQUIRE_TLS_BACKENDS=true여도 공백 DATABASE_URL은 필수값 누락으로 거부', () => {
    const error = loadError({ ...PROD_BASE, BFF_REQUIRE_TLS_BACKENDS: 'true', DATABASE_URL: '   ' });
    expect(error.message).toBe(DATABASE_URL_REQUIRED);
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

describe('loadConfig — 주제 파일로 나누어도 그대로인 것 (T279)', () => {
  const DEVELOPMENT_DEFAULTS: BffConfig = {
    isProduction: false,
    logFormat: 'pretty',
    logRequests: true,
    port: 3002,
    allowedOrigins: ['http://localhost:3000'],
    trustedProxyHops: 0,
    bodyLimitBytes: 102_400,
    databaseUrl: 'postgres://tooday:tooday@127.0.0.1:5432/tooday',
    pgPoolSize: 10,
    pgTimeouts: {
      statementTimeoutMs: 10_000,
      idleInTransactionTimeoutMs: 10_000,
      connectTimeoutMs: 5_000,
      queryResponseTimeoutMs: 30_000,
      idleTimeoutMs: 30_000,
      maxLifetimeSeconds: 1_800,
    },
    redisUrl: null,
    jwtSecret: 'tooday-dev-insecure-jwt-secret-change-me',
    jwtSecretPrevious: null,
    emailHashSecret: 'tooday-dev-insecure-email-hash-secret-change-me',
    accessCookieName: 'tooday_access',
    refreshCookieName: 'tooday_refresh',
    cookieSecure: false,
    accessTtlMs: 900_000,
    refreshIdleTtlMs: 1_209_600_000,
    refreshAbsoluteTtlMs: 7_776_000_000,
    refreshReuseGraceMs: 20_000,
    sessionCutoffCacheTtlMs: 30_000,
    rateLimits: {
      loginIp: { limit: 20, windowMs: 60_000 },
      loginEmailIp: { limit: 10, windowMs: 900_000 },
      loginEmail: { limit: 100, windowMs: 900_000 },
      signupIp: { limit: 5, windowMs: 3_600_000 },
      refreshIp: { limit: 60, windowMs: 60_000 },
      reauthUser: { limit: 5, windowMs: 900_000 },
      trpcUser: { limit: 600, windowMs: 60_000 },
      trpcAnon: { limit: 300, windowMs: 60_000 },
    },
    sseMaxConnectionsPerUser: 5,
    sseMaxLifetimeMs: 900_000,
    readsPerUser: 2,
    quotas: { tasksPerUser: 10_000, projectsPerUser: 200 },
    passwordHash: { concurrency: 4, queueLimit: 64 },
  };

  it('아무것도 설정하지 않으면 개발 기본값 전체가 이것이다', () => {
    expect(loadConfig({})).toEqual(DEVELOPMENT_DEFAULTS);
  });

  it('필수값만 넣은 운영 설정은 개발 기본값에서 이것만 다르다', () => {
    expect(loadConfig(PROD_BASE)).toEqual({
      ...DEVELOPMENT_DEFAULTS,
      isProduction: true,
      logFormat: 'json',
      allowedOrigins: ['https://tooday.app', 'https://www.tooday.app'],
      trustedProxyHops: 1,
      databaseUrl: PROD_BASE.DATABASE_URL,
      redisUrl: PROD_BASE.REDIS_URL,
      jwtSecret: PROD_BASE.BFF_JWT_SECRET,
      emailHashSecret: PROD_BASE.BFF_EMAIL_HASH_SECRET,
      accessCookieName: '__Host-tooday_at',
      refreshCookieName: '__Host-tooday_rt',
      cookieSecure: true,
    });
  });

  it('BFF_ALLOWED_ORIGINS는 항목마다 앞뒤 공백을 떼고 빈 항목을 버린다', () => {
    const { allowedOrigins } = loadConfig({ ...PROD_BASE, BFF_ALLOWED_ORIGINS: ' https://a.example , ,https://b.example, ' });
    expect(allowedOrigins).toEqual(['https://a.example', 'https://b.example']);
  });

  it('개발에서는 BFF_REQUIRE_TLS_BACKENDS=true여도 평문 DB·Redis로 기동한다', () => {
    const config = loadConfig({ BFF_REQUIRE_TLS_BACKENDS: 'true', REDIS_URL: 'redis://127.0.0.1:6379' });
    expect(config.redisUrl).toBe('redis://127.0.0.1:6379');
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
    'BFF_READS_PER_USER',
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
    expect(loadConfig({ BFF_READS_PER_USER: '4' }).readsPerUser).toBe(4);
  });

  it('DB 풀 타임아웃 기본값은 statement 10s · idle in tx 10s · connect 5s · 유휴 30s · 수명 30분, env로 조정', () => {
    expect(loadConfig({}).pgTimeouts).toEqual({
      statementTimeoutMs: 10_000,
      idleInTransactionTimeoutMs: 10_000,
      connectTimeoutMs: 5_000,
      queryResponseTimeoutMs: 30_000,
      idleTimeoutMs: 30_000,
      maxLifetimeSeconds: 1_800,
    });
    expect(loadConfig({ BFF_PG_STATEMENT_TIMEOUT_MS: '3000' }).pgTimeouts.statementTimeoutMs).toBe(3000);
    expect(loadConfig({ BFF_PG_MAX_LIFETIME_SECONDS: '600' }).pgTimeouts.maxLifetimeSeconds).toBe(600);
  });

  it('DB 응답 상한(T182)은 기본 30초, env로 조정하고 statement 상한 이하면 기동하지 않는다', () => {
    expect(loadConfig({ BFF_PG_QUERY_RESPONSE_TIMEOUT_MS: '45000' }).pgTimeouts.queryResponseTimeoutMs).toBe(45_000);
    expect(
      loadConfig({ BFF_PG_STATEMENT_TIMEOUT_MS: '20000', BFF_PG_QUERY_RESPONSE_TIMEOUT_MS: '20001' }).pgTimeouts
        .queryResponseTimeoutMs,
    ).toBe(20_001);
    for (const response of ['20000', '5000']) {
      expect(() => loadConfig({ BFF_PG_STATEMENT_TIMEOUT_MS: '20000', BFF_PG_QUERY_RESPONSE_TIMEOUT_MS: response })).toThrow(
        'BFF_PG_QUERY_RESPONSE_TIMEOUT_MS는 BFF_PG_STATEMENT_TIMEOUT_MS보다 커야 한다',
      );
    }
    expect(() => loadConfig({ BFF_PG_STATEMENT_TIMEOUT_MS: '40000' })).toThrow('BFF_PG_QUERY_RESPONSE_TIMEOUT_MS');
    for (const invalid of ['0', 'abc', '-1']) {
      expect(() => loadConfig({ BFF_PG_QUERY_RESPONSE_TIMEOUT_MS: invalid })).toThrow(ConfigError);
    }
  });
});

describe('loadConfig — 빈 env 값', () => {
  it.each(['', '   '])('%p는 미설정으로 보고 기본값을 쓴다', (blank) => {
    const config = loadConfig({
      BFF_PORT: blank,
      BFF_QUOTA_TASKS_PER_USER: blank,
      BFF_JWT_SECRET_PREVIOUS: blank,
    });
    expect(config.port).toBe(3002);
    expect(config.quotas.tasksPerUser).toBe(DEFAULT_USER_QUOTAS.tasksPerUser);
    expect(config.jwtSecretPrevious).toBeNull();
  });

  it('앞뒤 공백은 떼고 읽는다', () => {
    const config = loadConfig({
      BFF_PORT: ' 4000 ',
      BFF_QUOTA_TASKS_PER_USER: ' 500 ',
    });
    expect(config.port).toBe(4000);
    expect(config.quotas.tasksPerUser).toBe(500);
  });
});

describe('productionConfigWarnings — 배포 실수 경고(기동은 막지 않음)', () => {
  const codes = (env: Record<string, string | undefined>) => productionConfigWarnings(loadConfig(env)).map((w) => w.code);

  it('필수값과 TLS를 모두 갖춘 프로덕션 설정은 경고가 없다', () => {
    expect(() => loadConfig(PROD_BASE)).not.toThrow();
    expect(codes(PROD_BASE)).toEqual([]);
  });

  it('BFF_TRUSTED_PROXY_HOPS=0을 명시하면 기동하되 경고', () => {
    const env = { ...PROD_BASE, BFF_TRUSTED_PROXY_HOPS: '0' };
    expect(() => loadConfig(env)).not.toThrow();
    const warnings = productionConfigWarnings(loadConfig(env));
    expect(warnings.map((w) => w.code)).toEqual(['TRUSTED_PROXY_HOPS_ZERO']);
    expect(warnings[0]?.message).toContain('모든 사용자가 같은 IP');
  });

  it('단일 인스턴스 예외(REDIS_URL 없음)는 기동하되 경고', () => {
    const env = { ...PROD_BASE, REDIS_URL: undefined, BFF_SINGLE_INSTANCE: 'true' };
    expect(() => loadConfig(env)).not.toThrow();
    const warnings = productionConfigWarnings(loadConfig(env));
    expect(warnings.map((w) => w.code)).toEqual(['RATE_LIMIT_IN_MEMORY']);
    expect(warnings[0]?.message).toContain('N배');
  });

  it('개발·테스트에서는 경고하지 않는다', () => {
    expect(codes({ NODE_ENV: 'development', DATABASE_URL: 'postgres://localhost/x', REDIS_URL: 'redis://localhost' })).toEqual(
      [],
    );
    expect(codes({})).toEqual([]);
  });
});

describe('프로덕션 필수: 프록시 홉 (T052 B)', () => {
  it.each([
    ['미설정', undefined],
    ['빈 값', ''],
    ['공백', '  '],
  ])('BFF_TRUSTED_PROXY_HOPS가 %s이면 기동 실패', (_label, value) => {
    const error = loadError({ ...PROD_BASE, BFF_TRUSTED_PROXY_HOPS: value });
    expect(error).toBeInstanceOf(ConfigError);
    expect(error.message).toContain('BFF_TRUSTED_PROXY_HOPS');
  });

  it('0(직접 노출)과 양수는 명시하면 기동한다', () => {
    expect(loadConfig({ ...PROD_BASE, BFF_TRUSTED_PROXY_HOPS: '0' }).trustedProxyHops).toBe(0);
    expect(loadConfig({ ...PROD_BASE, BFF_TRUSTED_PROXY_HOPS: '2' }).trustedProxyHops).toBe(2);
  });

  it('개발에서는 미설정이어도 기동한다(기본 0)', () => {
    expect(loadConfig({ NODE_ENV: 'development' }).trustedProxyHops).toBe(0);
  });
});

describe('프로덕션 필수: Redis (T052 B)', () => {
  it('REDIS_URL이 없으면 기동 실패', () => {
    for (const value of [undefined, '', ' ']) {
      const error = loadError({ ...PROD_BASE, REDIS_URL: value });
      expect(error).toBeInstanceOf(ConfigError);
      expect(error.message).toContain('REDIS_URL');
      expect(error.message).toContain('BFF_SINGLE_INSTANCE');
    }
  });

  it('BFF_SINGLE_INSTANCE=false도 예외가 아니다', () => {
    expect(loadError({ ...PROD_BASE, REDIS_URL: undefined, BFF_SINGLE_INSTANCE: 'false' })).toBeInstanceOf(ConfigError);
  });

  it('BFF_SINGLE_INSTANCE=true(대소문자 무관)면 Redis 없이 기동한다', () => {
    for (const flag of ['true', 'TRUE', ' True ']) {
      expect(loadConfig({ ...PROD_BASE, REDIS_URL: undefined, BFF_SINGLE_INSTANCE: flag }).redisUrl).toBeNull();
    }
  });

  it("BFF_SINGLE_INSTANCE에 true/false 외의 값('yes', '1')은 기동 실패 — 오타로 방어가 꺼지지 않게", () => {
    for (const flag of ['yes', '1']) {
      const error = loadError({ ...PROD_BASE, REDIS_URL: undefined, BFF_SINGLE_INSTANCE: flag });
      expect(error).toBeInstanceOf(ConfigError);
      expect(error.message).toContain('BFF_SINGLE_INSTANCE');
    }
  });

  it('개발에서는 REDIS_URL 없이 기동한다', () => {
    expect(loadConfig({ NODE_ENV: 'development' }).redisUrl).toBeNull();
  });
});

describe('전송 암호화 검증 (T052 B)', () => {
  const codes = (env: Record<string, string | undefined>) => productionConfigWarnings(loadConfig(env)).map((w) => w.code);

  it.each(['require', 'verify-ca', 'verify-full', 'VERIFY-FULL'])('DATABASE_URL sslmode=%s는 TLS로 인정', (mode) => {
    expect(databaseUrlRequiresTls(`postgres://u:p@db:5432/t?sslmode=${mode}`)).toBe(true);
    expect(codes({ ...PROD_BASE, DATABASE_URL: `postgres://u:p@db:5432/t?application_name=bff&sslmode=${mode}` })).toEqual([]);
  });

  it.each([
    ['sslmode 없음', 'postgres://u:p@db:5432/t'],
    ['disable', 'postgres://u:p@db:5432/t?sslmode=disable'],
    ['prefer(평문 폴백)', 'postgres://u:p@db:5432/t?sslmode=prefer'],
    ['allow(평문 폴백)', 'postgres://u:p@db:5432/t?sslmode=allow'],
    ['ssl=true(sslmode 아님)', 'postgres://u:p@db:5432/t?ssl=true'],
    ['파싱 불가', 'not a url'],
  ])('DATABASE_URL이 %s이면 경고하고 기동은 한다', (_label, url) => {
    expect(databaseUrlRequiresTls(url)).toBe(false);
    const env = { ...PROD_BASE, DATABASE_URL: url };
    expect(() => loadConfig(env)).not.toThrow();
    const warnings = productionConfigWarnings(loadConfig(env));
    expect(warnings.map((w) => w.code)).toEqual(['DATABASE_TLS_DISABLED']);
    // 연결 문자열(자격증명 포함)은 메시지에 넣지 않는다
    expect(warnings[0]?.message).not.toContain('u:p@');
  });

  it('REDIS_URL이 redis://면 경고, rediss://면 경고 없음', () => {
    expect(redisUrlUsesTls('rediss://r:6380')).toBe(true);
    expect(redisUrlUsesTls('redis://r:6379')).toBe(false);
    expect(redisUrlUsesTls('redis://rediss.example:6379')).toBe(false);
    const warnings = productionConfigWarnings(loadConfig({ ...PROD_BASE, REDIS_URL: 'redis://:pw@r:6379' }));
    expect(warnings.map((w) => w.code)).toEqual(['REDIS_TLS_DISABLED']);
    expect(warnings[0]?.message).not.toContain('pw@');
  });

  it('평문 DB·Redis는 두 경고를 모두 남긴다', () => {
    expect(codes({ ...PROD_BASE, DATABASE_URL: 'postgres://u:p@db:5432/t', REDIS_URL: 'redis://r:6379' }).sort()).toEqual([
      'DATABASE_TLS_DISABLED',
      'REDIS_TLS_DISABLED',
    ]);
  });

  describe('BFF_REQUIRE_TLS_BACKENDS=true', () => {
    const STRICT = { ...PROD_BASE, BFF_REQUIRE_TLS_BACKENDS: 'true' };

    it('DB·Redis 모두 TLS면 기동한다', () => {
      expect(() => loadConfig(STRICT)).not.toThrow();
    });

    it('DB가 평문이면 기동 실패(연결 문자열은 메시지에 없다)', () => {
      const error = loadError({ ...STRICT, DATABASE_URL: 'postgres://u:p@db:5432/t?sslmode=prefer' });
      expect(error).toBeInstanceOf(ConfigError);
      expect(error.message).toContain('DATABASE_URL');
      expect(error.message).not.toContain('u:p@');
    });

    it('Redis가 평문이면 기동 실패(주소는 메시지에 없다)', () => {
      const error = loadError({ ...STRICT, REDIS_URL: 'redis://:pw@r:6379' });
      expect(error).toBeInstanceOf(ConfigError);
      expect(error.message).toContain('REDIS_URL');
      expect(error.message).not.toContain('pw@');
    });

    it('단일 인스턴스(Redis 없음)는 DB TLS만 보면 된다', () => {
      expect(() => loadConfig({ ...STRICT, REDIS_URL: undefined, BFF_SINGLE_INSTANCE: 'true' })).not.toThrow();
    });

    it('true/false 외의 값은 기동 실패', () => {
      expect(loadError({ ...PROD_BASE, BFF_REQUIRE_TLS_BACKENDS: 'on' }).message).toContain('BFF_REQUIRE_TLS_BACKENDS');
    });
  });
});

describe('인증 쿠키 이름 (T052 B)', () => {
  it('프로덕션 기본값은 __Host- 이름이다', () => {
    const config = loadConfig(PROD_BASE);
    expect(config.accessCookieName).toBe(PRODUCTION_ACCESS_COOKIE);
    expect(config.refreshCookieName).toBe(PRODUCTION_REFRESH_COOKIE);
    expect(PRODUCTION_ACCESS_COOKIE).toBe('__Host-tooday_at');
    expect(PRODUCTION_REFRESH_COOKIE).toBe('__Host-tooday_rt');
    expect(config.cookieSecure).toBe(true);
  });

  it('프로덕션에서 __Host- 접두사로 시작하는 다른 이름은 허용', () => {
    const config = loadConfig({ ...PROD_BASE, BFF_ACCESS_COOKIE: '__Host-a', BFF_REFRESH_COOKIE: '__Host-r' });
    expect([config.accessCookieName, config.refreshCookieName]).toEqual(['__Host-a', '__Host-r']);
  });

  it.each([
    ['BFF_ACCESS_COOKIE', 'tooday_access'],
    ['BFF_REFRESH_COOKIE', 'tooday_refresh'],
    ['BFF_ACCESS_COOKIE', '__Secure-tooday_at'],
    ['BFF_REFRESH_COOKIE', '__host-tooday_rt'],
  ])('프로덕션에서 %s=%s(접두사 없음·다른 접두사)면 기동 실패', (name, value) => {
    const error = loadError({ ...PROD_BASE, [name]: value });
    expect(error).toBeInstanceOf(ConfigError);
    expect(error.message).toContain(name);
  });

  it('개발은 http라 접두사 없는 이름을 쓴다', () => {
    const config = loadConfig({ NODE_ENV: 'development' });
    expect(config.accessCookieName).toBe('tooday_access');
    expect(config.refreshCookieName).toBe('tooday_refresh');
  });

  it('개발에서 __Host-/__Secure- 이름은 브라우저가 버리므로 기동 실패', () => {
    expect(loadError({ BFF_ACCESS_COOKIE: '__Host-tooday_at' }).message).toContain('BFF_ACCESS_COOKIE');
    expect(loadError({ BFF_REFRESH_COOKIE: '__Secure-tooday_rt' }).message).toContain('BFF_REFRESH_COOKIE');
  });

  it('액세스와 리프레시 이름이 같으면 기동 실패', () => {
    expect(loadError({ BFF_ACCESS_COOKIE: 'same', BFF_REFRESH_COOKIE: 'same' })).toBeInstanceOf(ConfigError);
  });
});

describe('loadDatabaseUrl (T057)', () => {
  it('개발은 로컬 기본값, 프로덕션은 필수', () => {
    expect(loadDatabaseUrl({})).toBe(DEV_DATABASE_URL);
    expect(loadDatabaseUrl({ DATABASE_URL: 'postgres://h/db' })).toBe('postgres://h/db');
    expect(() => loadDatabaseUrl({ NODE_ENV: 'production' })).toThrow(ConfigError);
  });

  it.each([undefined, '', '   ', '\t\n'])('프로덕션 DATABASE_URL %p는 loadConfig와 같은 메시지로 거부', (value) => {
    expect(() => loadDatabaseUrl({ NODE_ENV: 'production', DATABASE_URL: value })).toThrow(DATABASE_URL_REQUIRED);
  });
});

describe('loadAppLogin (T253)', () => {
  const appUrl = (credentials: string) => `postgres://${credentials}@db.internal:5432/tooday?sslmode=verify-full`;

  it('주소에서 사용자와 비밀번호만 꺼내고, 퍼센트로 적은 글자를 푼다', () => {
    expect(loadAppLogin({ APP_DATABASE_URL: appUrl('app:pw') })).toEqual({ user: 'app', password: 'pw' });
    expect(loadAppLogin({ APP_DATABASE_URL: ` ${appUrl('app%5F1:%21p%40%2F%7E')}\n` })).toEqual({
      user: 'app_1',
      password: '!p@/~',
    });
  });

  it.each([undefined, '', '   ', '\t\n'])('APP_DATABASE_URL이 %p이면 개발은 계정을 만들지 않고, 프로덕션은 거부한다', (value) => {
    expect(loadAppLogin({ APP_DATABASE_URL: value })).toBeNull();
    expect(() => loadAppLogin({ NODE_ENV: 'production', APP_DATABASE_URL: value })).toThrow(
      new ConfigError('APP_DATABASE_URL은 프로덕션에서 필수다 (마이그레이션이 앱의 로그인 계정을 만든다).'),
    );
  });

  it.each([
    ['주소가 아님', 'app:pw'],
    ['사용자 없음', appUrl(':pw')],
    ['비밀번호 없음', appUrl('app')],
    ['비밀번호에 공백', appUrl('app:p%20w')],
    ['비밀번호에 제어 문자', appUrl('app:pw%0A')],
    ['비밀번호에 ASCII가 아닌 글자', appUrl('app:%C3%A9')],
    ['풀 수 없는 퍼센트', appUrl('app:%zz')],
  ])('%s이면 환경과 상관없이 거부하고 값은 메시지에 찍지 않는다', (_label, value) => {
    for (const NODE_ENV of ['production', 'development']) {
      expect(() => loadAppLogin({ NODE_ENV, APP_DATABASE_URL: value })).toThrow(
        new ConfigError('APP_DATABASE_URL에 사용자와 공백 없는 ASCII 비밀번호가 있어야 한다.'),
      );
    }
  });
});

describe('DB·Redis 주소는 한 번 읽은 값으로 검사하고 쓴다 (T198)', () => {
  it.each([
    ['개발, 미설정', { NODE_ENV: 'development' }, DEV_DATABASE_URL],
    ['개발, 공백', { NODE_ENV: 'development', DATABASE_URL: '   ' }, DEV_DATABASE_URL],
    ['개발, 앞뒤 공백', { NODE_ENV: 'development', DATABASE_URL: ' postgres://h/db\n' }, 'postgres://h/db'],
    [
      '프로덕션, 앞뒤 공백',
      { ...PROD_BASE, DATABASE_URL: ' postgres://u:p@db.internal:5432/tooday?sslmode=verify-full\n' },
      'postgres://u:p@db.internal:5432/tooday?sslmode=verify-full',
    ],
  ])('DATABASE_URL(%s): loadConfig와 loadDatabaseUrl이 같은 값', (_label, env, expected) => {
    expect(loadConfig(env).databaseUrl).toBe(expected);
    expect(loadDatabaseUrl(env)).toBe(expected);
  });

  it.each([undefined, '', '   ', '\t\n'])('개발 REDIS_URL %p는 없는 것으로 본다', (value) => {
    expect(loadConfig({ NODE_ENV: 'development', REDIS_URL: value }).redisUrl).toBeNull();
  });

  it('프로덕션 단일 인스턴스 + 공백 REDIS_URL은 메모리로 세고, 경고도 그 값을 말한다', () => {
    const config = loadConfig({ ...PROD_BASE, REDIS_URL: '   ', BFF_SINGLE_INSTANCE: 'true' });
    expect(config.redisUrl).toBeNull();
    expect(productionConfigWarnings(config).map((w) => w.code)).toEqual(['RATE_LIMIT_IN_MEMORY']);
  });

  it('TLS 강제 + 단일 인스턴스 + 공백 REDIS_URL은 Redis 없음으로 보고 기동한다', () => {
    const config = loadConfig({
      ...PROD_BASE,
      BFF_REQUIRE_TLS_BACKENDS: 'true',
      BFF_SINGLE_INSTANCE: 'true',
      REDIS_URL: '   ',
    });
    expect(config.redisUrl).toBeNull();
    expect(productionConfigWarnings(config).map((w) => w.code)).toEqual(['RATE_LIMIT_IN_MEMORY']);
  });

  it('프로덕션 REDIS_URL 앞뒤 공백은 떼고 쓰며, TLS 판단도 뗀 값으로 한다', () => {
    const config = loadConfig({ ...PROD_BASE, REDIS_URL: ' rediss://r.internal:6380\n' });
    expect(config.redisUrl).toBe('rediss://r.internal:6380');
    expect(productionConfigWarnings(config)).toEqual([]);
  });
});

describe('loadLogFormat (T197·T205)', () => {
  const cases: [Record<string, string>, 'json' | 'pretty'][] = [
    [{}, 'pretty'],
    [{ NODE_ENV: 'development' }, 'pretty'],
    [{ NODE_ENV: 'production' }, 'json'],
    [{ BFF_LOG_FORMAT: 'json' }, 'json'],
    [{ NODE_ENV: 'production', BFF_LOG_FORMAT: 'json' }, 'json'],
    [{ BFF_LOG_FORMAT: 'pretty' }, 'pretty'],
    [{ NODE_ENV: 'production', BFF_LOG_FORMAT: 'pretty' }, 'pretty'],
  ];
  const rejected: Record<string, string>[] = [
    { BFF_LOG_FORMAT: '' },
    { NODE_ENV: 'production', BFF_LOG_FORMAT: '' },
    { BFF_LOG_FORMAT: 'yaml' },
    { NODE_ENV: 'production', BFF_LOG_FORMAT: 'yaml' },
    { BFF_LOG_FORMAT: 'JSON' },
  ];
  const fullEnv = (env: Record<string, string>) => (env.NODE_ENV === 'production' ? { ...PROD_BASE, ...env } : env);

  it.each(cases)('%o → %s', (env, expected) => {
    expect(loadLogFormat(env)).toBe(expected);
  });

  it.each(cases)('loadConfig도 같은 규칙을 쓴다: %o', (env) => {
    expect(loadConfig(fullEnv(env)).logFormat).toBe(loadLogFormat(fullEnv(env)));
  });

  it.each(rejected)('규칙 밖 %o는 loadLogFormat도 loadConfig도 거부한다', (env) => {
    expect(() => loadLogFormat(env)).toThrow(LOG_FORMAT_INVALID);
    expect(loadError(fullEnv(env)).message).toBe(LOG_FORMAT_INVALID);
  });
});

describe('NODE_ENV는 정확한 값만 받는다 (T202)', () => {
  it('규칙 밖 값이면 loadConfig는 기동하지 않는다', () => {
    expect(loadError({ ...PROD_BASE, NODE_ENV: 'production\n' }).message).toBe(NODE_ENV_INVALID);
    expect(loadError({ NODE_ENV: 'Production' }).message).toBe(NODE_ENV_INVALID);
  });

  it('loadDatabaseUrl은 DATABASE_URL이 있어도 먼저 NODE_ENV를 검사한다', () => {
    expect(() => loadDatabaseUrl({ NODE_ENV: 'production\n' })).toThrow(NODE_ENV_INVALID);
    expect(() => loadDatabaseUrl({ NODE_ENV: 'production\n', DATABASE_URL: PROD_BASE.DATABASE_URL })).toThrow(NODE_ENV_INVALID);
  });

  it.each(['production\n', 'Production', 'staging'])(
    '로거용 readLogFormat은 던지지 않고 규칙 밖 %p를 프로덕션(json)으로 본다',
    (value) => {
      expect(readLogFormat({ NODE_ENV: value })).toBe('json');
    },
  );

  it.each([
    ['test', false],
    ['development', true],
    [undefined, true],
    ['production', true],
  ] as const)('logRequests: NODE_ENV %p → %p', (value, expected) => {
    const env = value === 'production' ? PROD_BASE : { NODE_ENV: value };
    expect(loadConfig(env).logRequests).toBe(expected);
  });
});
