import { describe, expect, it } from 'bun:test';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { loadConfig } from '#bff/platform/config';
import { DEV_EMAIL_HASH_SECRET } from '#bff/platform/config/secrets';
import { ConfigError } from '#bff/platform/config-error';

const JWT_SECRET = 'test-only-not-a-secret-jwt-current-0123456789';
const EMAIL_HASH_SECRET = 'test-only-not-a-secret-email-hash-0123456789';
const KEY_BODY = 'test-only-not-a-secret-rotating-key-0123456789';
const DEV_JWT_SECRET = 'tooday-dev-insecure-jwt-secret-change-me';

const PROD_BASE = {
  NODE_ENV: 'production',
  BFF_JWT_SECRET: JWT_SECRET,
  BFF_EMAIL_HASH_SECRET: EMAIL_HASH_SECRET,
  BFF_ALLOWED_ORIGINS: 'https://tooday.app',
  DATABASE_URL: 'postgres://u:p@db.internal:5432/tooday',
  BFF_TRUSTED_PROXY_HOPS: '1',
  REDIS_URL: 'rediss://r.internal:6380',
};
const DEV_BASE = { NODE_ENV: 'development', BFF_JWT_SECRET: JWT_SECRET, BFF_EMAIL_HASH_SECRET: EMAIL_HASH_SECRET };

const SECRET_NAMES = ['BFF_JWT_SECRET', 'BFF_EMAIL_HASH_SECRET', 'BFF_JWT_SECRET_PREVIOUS'] as const;
const ENVIRONMENTS = [
  ['개발', DEV_BASE],
  ['프로덕션', PROD_BASE],
] as const;

const PADDED = [
  ['앞 공백', ` ${KEY_BODY}`],
  ['뒤 LF', `${KEY_BODY}\n`],
  ['뒤 CRLF', `${KEY_BODY}\r\n`],
  ['앞 TAB', `\t${KEY_BODY}`],
  ['뒤 NBSP', `${KEY_BODY}\u00A0`],
  ['앞 BOM', `\uFEFF${KEY_BODY}`],
  ['뒤 줄 구분자', `${KEY_BODY}\u2028`],
  ['뒤 전각 공백', `${KEY_BODY}\u3000`],
] as const;

const BLANK = [
  ['빈 문자열', ''],
  ['공백 하나', ' '],
  ['줄바꿈', '\n'],
  ['공백 40자', ' '.repeat(40)],
] as const;

function configErrorOf(env: Record<string, string | undefined>): ConfigError {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error('ConfigError가 나지 않았다');
}

function readBack(config: ReturnType<typeof loadConfig>, name: (typeof SECRET_NAMES)[number]): string | null | undefined {
  if (name === 'BFF_JWT_SECRET') return config.jwtSecret;
  if (name === 'BFF_EMAIL_HASH_SECRET') return config.emailHashSecret;
  return config.jwtSecretPrevious;
}

describe('시크릿 env 앞뒤 공백 — 떼지 않고 기동 실패 (T200)', () => {
  for (const [envLabel, base] of ENVIRONMENTS) {
    for (const name of SECRET_NAMES) {
      it.each(PADDED)(`${envLabel} ${name}: %s`, (_label, value) => {
        const error = configErrorOf({ ...base, [name]: value });
        expect(error.message).toStartWith(`${name}의 앞뒤에 공백·줄바꿈이 있다.`);
        expect(error.message).not.toContain(KEY_BODY);
      });
    }
  }

  it('현재 키는 유효하고 이전 키에만 줄바꿈이 붙으면 이전 키 이름으로 거부한다', () => {
    const error = configErrorOf({ ...PROD_BASE, BFF_JWT_SECRET_PREVIOUS: `${KEY_BODY}\n` });
    expect(error.message).toStartWith('BFF_JWT_SECRET_PREVIOUS의');
  });

  it('현재 키가 공백만이면 기본값과 비교해 "같은 키"를 거부한다', () => {
    const error = configErrorOf({ NODE_ENV: 'development', BFF_JWT_SECRET: '   ', BFF_JWT_SECRET_PREVIOUS: DEV_JWT_SECRET });
    expect(error.message).toStartWith('BFF_JWT_SECRET_PREVIOUS가 BFF_JWT_SECRET와 같다.');
  });

  it('같은 키에 줄바꿈을 붙여 둘에 넣어도 "같은 키" 검사를 피하지 못한다', () => {
    for (const [, base] of ENVIRONMENTS) {
      const error = configErrorOf({ ...base, BFF_JWT_SECRET: `${KEY_BODY}\n`, BFF_JWT_SECRET_PREVIOUS: `${KEY_BODY}\n` });
      expect(error.message).toStartWith('BFF_JWT_SECRET의');
    }
  });
});

describe('시크릿 env 빈 값·공백만 — 미설정으로 본다 (T200)', () => {
  describe.each(BLANK)('%s', (_label, blank) => {
    it('프로덕션 BFF_JWT_SECRET은 필수값 누락으로 거부한다', () => {
      expect(configErrorOf({ ...PROD_BASE, BFF_JWT_SECRET: blank }).message).toBe(
        'BFF_JWT_SECRET는 프로덕션에서 필수다 (액세스 토큰 서명 키).',
      );
    });

    it('프로덕션 BFF_EMAIL_HASH_SECRET은 필수값 누락으로 거부한다', () => {
      expect(configErrorOf({ ...PROD_BASE, BFF_EMAIL_HASH_SECRET: blank }).message).toBe(
        'BFF_EMAIL_HASH_SECRET는 프로덕션에서 필수다.',
      );
    });

    it('개발 BFF_JWT_SECRET·BFF_EMAIL_HASH_SECRET은 기본값을 쓴다', () => {
      const config = loadConfig({ NODE_ENV: 'development', BFF_JWT_SECRET: blank, BFF_EMAIL_HASH_SECRET: blank });
      expect(config.jwtSecret).toBe(DEV_JWT_SECRET);
      expect(config.emailHashSecret).toBe(DEV_EMAIL_HASH_SECRET);
    });

    it.each(ENVIRONMENTS)('%s BFF_JWT_SECRET_PREVIOUS는 null이다', (_envLabel, base) => {
      expect(loadConfig({ ...base, BFF_JWT_SECRET_PREVIOUS: blank }).jwtSecretPrevious).toBeNull();
    });
  });
});

describe('가운데 공백은 그대로 쓴다 (T200)', () => {
  const inner = 'test-only not-a-secret\tinner whitespace\u3000key-0123';

  for (const [envLabel, base] of ENVIRONMENTS) {
    it.each(SECRET_NAMES)(`${envLabel} %s는 원문 그대로 읽는다`, (name) => {
      expect(readBack(loadConfig({ ...base, [name]: inner }), name)).toBe(inner);
    });
  }
});

describe('trim이 떼지 않는 문자는 공백이 아니다 (T200)', () => {
  const edges = [
    ['앞 NEL', `\u0085${KEY_BODY}`],
    ['뒤 NEL', `${KEY_BODY}\u0085`],
    ['앞 ZWSP', `\u200B${KEY_BODY}`],
    ['뒤 ZWSP', `${KEY_BODY}\u200B`],
  ] as const;

  for (const [envLabel, base] of ENVIRONMENTS) {
    for (const name of SECRET_NAMES) {
      it.each(edges)(`${envLabel} ${name}: %s는 원문 그대로 읽는다`, (_label, value) => {
        expect(readBack(loadConfig({ ...base, [name]: value }), name)).toBe(value);
      });
    }
  }
});

describe('회전 연속성 — 같은 값은 현재 키로도 이전 키로도 같게 읽힌다 (T200)', () => {
  it('회전 전 현재 키로 서명한 토큰을 회전 2단계 설정이 검증한다', async () => {
    const before = loadConfig({ ...PROD_BASE, BFF_JWT_SECRET: KEY_BODY });
    const after = loadConfig({ ...PROD_BASE, BFF_JWT_SECRET: JWT_SECRET, BFF_JWT_SECRET_PREVIOUS: KEY_BODY });
    expect(after.jwtSecretPrevious).toBe(before.jwtSecret);

    const token = await createAccessTokenService({ secret: before.jwtSecret, previousSecret: null, ttlMs: 60_000 }).sign({
      userId: 'u1',
      sessionId: 's1',
    });
    const verifier = createAccessTokenService({
      secret: after.jwtSecret,
      previousSecret: after.jwtSecretPrevious,
      ttlMs: 60_000,
    });
    expect(await verifier.verify(token)).toMatchObject({ userId: 'u1', sessionId: 's1' });
  });
});
