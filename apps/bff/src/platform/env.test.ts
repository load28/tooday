import { describe, expect, it } from 'bun:test';
import { loadConfig } from '#bff/platform/config';
import {
  DEFAULT_RATE_LIMITS,
  DEFAULT_SSE_MAX_CONNECTIONS,
  DEFAULT_SSE_MAX_CONNECTIONS_PER_USER,
  DEFAULT_SSE_MAX_LIFETIME_MS,
} from '#bff/platform/config/limits';
import { ConfigError } from '#bff/platform/config-error';
import { type Env, nonEmpty, readBooleanFlag, readInteger, readSecret } from '#bff/platform/env';
import { SAFE_INTEGER } from '#bff/platform/number-limits';
import { loadRuntimeConfig } from '#bff/platform/runtime-config';

const NAME = 'BFF_X';

describe('readInteger (T275)', () => {
  const read = (value: string | undefined, min = 0) =>
    readInteger({ [NAME]: value }, NAME, { fallback: 42, min, max: SAFE_INTEGER });

  it.each([undefined, '', '  ', '\n'])('비어 있으면(%j) 기본값이다', (value) => {
    expect(read(value)).toBe(42);
  });

  it.each([
    ['0', 0],
    [' 7\n', 7],
    ['1e3', 1000],
    ['0x10', 16],
  ])('정수면(%j) 앞뒤 공백을 떼고 읽는다', (value, expected) => {
    expect(read(value)).toBe(expected);
  });

  it.each(['1.5', '0.5', '-1', 'abc', '1,000', 'NaN', 'Infinity', '1e309'])(
    '정수가 아니거나 최솟값보다 작으면(%s) 거절한다',
    (value) => {
      expect(() => read(value)).toThrow(new ConfigError(`${NAME}는 0 이상의 정수여야 한다.`));
    },
  );

  it('0을 받을지는 최솟값이 정한다', () => {
    expect(() => read('0', 1)).toThrow(new ConfigError(`${NAME}는 1 이상의 정수여야 한다.`));
    expect(read('1', 1)).toBe(1);
  });

  it('상한까지 받고, 넘으면 까닭을 말하며 거절한다 (T323)', () => {
    const max = { value: 10, reason: '열까지만 센다' };
    const upToTen = (value: string) => readInteger({ [NAME]: value }, NAME, { fallback: 1, min: 0, max });
    expect(upToTen('10')).toBe(10);
    expect(() => upToTen('11')).toThrow(new ConfigError(`${NAME}는 10 이하여야 한다 (열까지만 센다).`));
  });

  it('상한을 빠뜨리면 타입 오류다 — 따로 없으면 SAFE_INTEGER라고 쓴다 (T323)', () => {
    // @ts-expect-error
    expect(readInteger({}, NAME, { fallback: 1, min: 0 })).toBe(1);
  });
});

describe('readBooleanFlag (T275)', () => {
  const read = (value: string | undefined, fallback?: boolean) => readBooleanFlag({ [NAME]: value }, NAME, fallback);

  it('비어 있으면 기본값이고, 기본값을 주지 않으면 false다', () => {
    expect([read(undefined), read(' '), read(undefined, true), read('', true)]).toEqual([false, false, true, true]);
  });

  it('true와 false만 대소문자와 앞뒤 공백 없이 보고, 나머지는 거절한다', () => {
    expect([read(' TRUE '), read('False', true)]).toEqual([true, false]);
    for (const bad of ['yes', '1', '0']) expect(() => read(bad)).toThrow(new ConfigError(`${NAME}는 true 또는 false여야 한다.`));
  });
});

describe('nonEmpty와 readSecret (T275)', () => {
  it('nonEmpty는 앞뒤 공백을 떼고, 공백뿐이면 미설정으로 본다', () => {
    expect([nonEmpty(' a b '), nonEmpty(' \n'), nonEmpty(undefined)]).toEqual(['a b', null, null]);
  });

  it('readSecret은 다듬지 않고 앞뒤 공백을 거절하며, 오류에 값을 싣지 않는다', () => {
    expect(readSecret({ [NAME]: 'a b' }, NAME)).toBe('a b');
    expect(readSecret({ [NAME]: '  ' }, NAME)).toBeNull();
    for (const value of [' hidden', 'hidden\n']) {
      expect(() => readSecret({ [NAME]: value }, NAME)).toThrow(NAME);
      expect(() => readSecret({ [NAME]: value }, NAME)).not.toThrow('hidden');
    }
  });
});

describe('숫자 설정의 최솟값·정수·기본값 (T275)', () => {
  const ZERO_ALLOWED = [
    'BFF_PORT',
    'BFF_TRUSTED_PROXY_HOPS',
    'BFF_REFRESH_REUSE_GRACE_MS',
    'BFF_SHUTDOWN_DRAIN_DELAY_MS',
    'BFF_SHUTDOWN_TIMEOUT_MS',
    'BFF_SHUTDOWN_SSE_SPREAD_MS',
  ];
  const AT_LEAST_ONE = [
    'BFF_ACCESS_TTL_MS',
    'BFF_REFRESH_IDLE_TTL_MS',
    'BFF_REFRESH_ABSOLUTE_TTL_MS',
    'BFF_SESSION_CUTOFF_CACHE_TTL_MS',
    'BFF_SSE_MAX_CONNECTIONS_PER_USER',
    'BFF_SSE_MAX_CONNECTIONS',
    'BFF_SSE_MAX_LIFETIME_MS',
    'BFF_READS_PER_USER',
    'BFF_BODY_LIMIT_BYTES',
    'BFF_PASSWORD_HASH_CONCURRENCY',
    'BFF_PASSWORD_HASH_QUEUE',
    'BFF_QUOTA_TASKS_PER_USER',
    'BFF_QUOTA_PROJECTS_PER_USER',
    'BFF_PG_POOL_SIZE',
    'BFF_PG_STATEMENT_TIMEOUT_MS',
    'BFF_PG_QUERY_RESPONSE_TIMEOUT_MS',
    'BFF_PG_IDLE_IN_TX_TIMEOUT_MS',
    'BFF_PG_CONNECT_TIMEOUT_MS',
    'BFF_PG_IDLE_TIMEOUT_MS',
    'BFF_PG_MAX_LIFETIME_SECONDS',
    'BFF_IDLE_TIMEOUT_SECONDS',
    'BFF_EXPECTED_REPLICAS',
    ...[
      'LOGIN_IP',
      'LOGIN_EMAIL_IP',
      'LOGIN_EMAIL',
      'SIGNUP_IP',
      'REFRESH_IP',
      'REAUTH_USER',
      'WEB_TICKET_USER',
      'WEB_SESSION_IP',
      'TRPC_USER',
      'TRPC_ANON',
    ].flatMap((rule) => [`BFF_RATE_LIMIT_${rule}`, `BFF_RATE_LIMIT_${rule}_WINDOW_MS`]),
  ];
  const errorOf = (env: Env): string | null => {
    try {
      loadConfig(env);
      loadRuntimeConfig(env);
      return null;
    } catch (error) {
      return String(error);
    }
  };

  it.each([...ZERO_ALLOWED.map((name) => [name, 0] as const), ...AT_LEAST_ONE.map((name) => [name, 1] as const)])(
    '%s는 %d 이상의 정수만 받는다',
    (name, min) => {
      const rejected = String(new ConfigError(`${name}는 ${min} 이상의 정수여야 한다.`));
      expect([errorOf({ [name]: String(min - 1) }), errorOf({ [name]: '7.5' })]).toEqual([rejected, rejected]);
      expect(errorOf({ [name]: String(min) })).not.toBe(rejected);
    },
  );

  const COOKIE = { max: 34_560_000_000, because: '쿠키' };
  const TIMER = { max: 2_147_483_647, because: '타이머' };
  const NO_LIMIT_OF_ITS_OWN = { max: Number.MAX_SAFE_INTEGER, because: '정확히 셀 수 있는' };
  const UPPER_BOUNDS: Record<string, { max: number; because: string }> = {
    BFF_PORT: { max: 65_535, because: '포트' },
    BFF_BODY_LIMIT_BYTES: { max: 134_217_728, because: '요청 본문' },
    BFF_IDLE_TIMEOUT_SECONDS: { max: 255, because: 'Bun 제약' },
    BFF_SESSION_CUTOFF_CACHE_TTL_MS: { max: 30_000, because: '옛 토큰' },
    BFF_SHUTDOWN_SSE_SPREAD_MS: { max: 20_000, because: 'BFF_SHUTDOWN_TIMEOUT_MS' },
    BFF_ACCESS_TTL_MS: COOKIE,
    BFF_REFRESH_ABSOLUTE_TTL_MS: COOKIE,
    BFF_SSE_MAX_LIFETIME_MS: TIMER,
    BFF_PG_STATEMENT_TIMEOUT_MS: TIMER,
    BFF_PG_QUERY_RESPONSE_TIMEOUT_MS: TIMER,
    BFF_PG_IDLE_IN_TX_TIMEOUT_MS: TIMER,
    BFF_PG_CONNECT_TIMEOUT_MS: TIMER,
    BFF_PG_IDLE_TIMEOUT_MS: TIMER,
    BFF_PG_MAX_LIFETIME_SECONDS: { max: 2_147_483, because: '타이머' },
  };

  it.each([...ZERO_ALLOWED, ...AT_LEAST_ONE])('%s는 상한까지만 받고, 넘으면 제 까닭을 말한다 (T323)', (name) => {
    const { max, because } = UPPER_BOUNDS[name] ?? NO_LIMIT_OF_ITS_OWN;
    const [rejected, reason] = errorOf({ [name]: String(max + 1) })?.split(' (') ?? [];
    expect(rejected).toBe(`ConfigError: ${name}는 ${max} 이하여야 한다`);
    expect(reason).toContain(because);
    expect(errorOf({ [name]: String(max) }) ?? '').not.toContain('이하여야 한다');
  });

  it('비어 있으면 저마다의 기본값이다', () => {
    expect(loadConfig({})).toMatchObject({
      rateLimits: DEFAULT_RATE_LIMITS,
      sseMaxConnectionsPerUser: DEFAULT_SSE_MAX_CONNECTIONS_PER_USER,
      sseMaxConnections: DEFAULT_SSE_MAX_CONNECTIONS,
      sseMaxLifetimeMs: DEFAULT_SSE_MAX_LIFETIME_MS,
      accessTtlMs: 900_000,
      refreshIdleTtlMs: 1_209_600_000,
      refreshAbsoluteTtlMs: 7_776_000_000,
      refreshReuseGraceMs: 20_000,
      pgPoolSize: 10,
    });
  });

  it('저마다 제 이름의 값을 읽는다', () => {
    const config = loadConfig({
      BFF_RATE_LIMIT_LOGIN_IP: '11',
      BFF_RATE_LIMIT_LOGIN_IP_WINDOW_MS: '12',
      BFF_SSE_MAX_CONNECTIONS_PER_USER: '13',
      BFF_SSE_MAX_LIFETIME_MS: '14',
      BFF_ACCESS_TTL_MS: '15',
      BFF_REFRESH_IDLE_TTL_MS: '16',
      BFF_REFRESH_ABSOLUTE_TTL_MS: '17',
      BFF_REFRESH_REUSE_GRACE_MS: '18',
      BFF_PG_POOL_SIZE: '19',
      BFF_PG_IDLE_IN_TX_TIMEOUT_MS: '20',
      BFF_PG_CONNECT_TIMEOUT_MS: '21',
      BFF_PG_IDLE_TIMEOUT_MS: '22',
      BFF_SSE_MAX_CONNECTIONS: '23',
    });
    expect(config).toMatchObject({
      rateLimits: { loginIp: { limit: 11, windowMs: 12 } },
      sseMaxConnectionsPerUser: 13,
      sseMaxConnections: 23,
      sseMaxLifetimeMs: 14,
      accessTtlMs: 15,
      refreshIdleTtlMs: 16,
      refreshAbsoluteTtlMs: 17,
      refreshReuseGraceMs: 18,
      pgPoolSize: 19,
      pgTimeouts: { idleInTransactionTimeoutMs: 20, connectTimeoutMs: 21, idleTimeoutMs: 22 },
    });
  });

  const readNames = (): string[] => {
    const names = new Set<string>();
    const recorder = new Proxy<Env>(
      {},
      {
        get: (_, name) => {
          names.add(String(name));
          return undefined;
        },
      },
    );
    loadConfig(recorder);
    loadRuntimeConfig(recorder);
    return [...names];
  };

  it.each(['7.5', '9007199254740992'])('설정이 읽는 이름마다 %s를 넣으면, 거절하거나 숫자를 바꾸지 않는다', (value) => {
    const numbersOf = (env: Env) =>
      JSON.stringify({ ...loadConfig(env), ...loadRuntimeConfig(env) }, (_, field) =>
        typeof field === 'number' || (typeof field === 'object' && field !== null) ? field : undefined,
      );
    const defaults = numbersOf({});
    const changed = readNames().filter((name) => {
      const env = { [name]: value };
      return errorOf(env) === null && numbersOf(env) !== defaults;
    });
    expect(changed).toEqual([]);
  });

  it('숫자를 읽는 이름은 모두 위의 표에 있다 (T323)', () => {
    const numeric = readNames().filter((name) => errorOf({ [name]: '7.5' })?.includes('이상의 정수여야 한다'));
    expect(numeric.sort()).toEqual([...ZERO_ALLOWED, ...AT_LEAST_ONE].sort());
  });
});
