import { describe, expect, it } from 'bun:test';
import { type AccessTokenClaims, createAccessTokenService } from '#bff/modules/auth/access-token';
import { loadConfig } from '#bff/platform/config';

const STRONG = 'x'.repeat(32);
/** B 프로덕션 기동 필수값 — JWT 이전 키만 바꿔 가며 검증한다 */
const PROD_BASE = {
  NODE_ENV: 'production',
  BFF_JWT_SECRET: STRONG,
  BFF_ALLOWED_ORIGINS: 'https://tooday.app',
  DATABASE_URL: 'postgres://u:p@db.internal:5432/tooday',
  BFF_EMAIL_HASH_SECRET: 'test-only-not-a-secret-email-hash-32b',
  // T052 B 프로덕션 필수값
  BFF_TRUSTED_PROXY_HOPS: '1',
  REDIS_URL: 'rediss://r.internal:6380',
};

describe('JWT 키 회전 설정 (T051 D)', () => {
  it('BFF_JWT_SECRET_PREVIOUS가 없으면 null', () => {
    expect(loadConfig({}).jwtSecretPrevious).toBeNull();
  });

  it('개발 환경에서는 그대로 읽는다', () => {
    expect(loadConfig({ BFF_JWT_SECRET_PREVIOUS: 'short' }).jwtSecretPrevious).toBe('short');
  });

  it('프로덕션: 32바이트 이상이면 통과', () => {
    const config = loadConfig({ ...PROD_BASE, BFF_JWT_SECRET_PREVIOUS: 'y'.repeat(32) });
    expect(config.jwtSecretPrevious).toBe('y'.repeat(32));
  });

  it('프로덕션: 32바이트 미만이면 기동 실패하고 값은 메시지에 넣지 않는다', () => {
    const run = () => loadConfig({ ...PROD_BASE, BFF_JWT_SECRET_PREVIOUS: 'tiny-secret-value' });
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
        ...PROD_BASE,
        BFF_JWT_SECRET_PREVIOUS: 'tooday-dev-insecure-jwt-secret-change-me',
      }),
    ).toThrow('BFF_JWT_SECRET_PREVIOUS');
  });

  it('현재 키와 같으면 기동 실패하고 값은 메시지에 넣지 않는다 (v1.6)', () => {
    const same = 'test-only-not-a-secret-same-0123456789';
    for (const env of [
      { BFF_JWT_SECRET: same, BFF_JWT_SECRET_PREVIOUS: same },
      { ...PROD_BASE, BFF_JWT_SECRET: same, BFF_JWT_SECRET_PREVIOUS: same },
      { BFF_JWT_SECRET_PREVIOUS: 'tooday-dev-insecure-jwt-secret-change-me' }, // 개발 기본값 키와 동일
    ]) {
      expect(() => loadConfig(env)).toThrow('BFF_JWT_SECRET_PREVIOUS');
      try {
        loadConfig(env);
      } catch (error) {
        expect(String(error)).not.toContain(same);
      }
    }
  });
});

const K0 = 'test-only-rotation-key-0-0123456789ab';
const K1 = 'test-only-rotation-key-1-0123456789ab';
const STAGES = {
  S0: { BFF_JWT_SECRET: K0 },
  S1: { BFF_JWT_SECRET: K0, BFF_JWT_SECRET_PREVIOUS: K1 },
  S2: { BFF_JWT_SECRET: K1, BFF_JWT_SECRET_PREVIOUS: K0 },
  S3: { BFF_JWT_SECRET: K1 },
} as const;
type Stage = keyof typeof STAGES;

const T0 = Date.UTC(2026, 11, 16, 0, 0, 0);
const CLAIMS: AccessTokenClaims = { userId: 'user-1', sessionId: 'session-1' };

const stageConfig = (stage: Stage) => loadConfig({ ...PROD_BASE, ...STAGES[stage] });

const pod = (stage: Stage, nowMs = T0) => {
  const config = stageConfig(stage);
  return createAccessTokenService({
    secret: config.jwtSecret,
    previousSecret: config.jwtSecretPrevious,
    ttlMs: config.accessTtlMs,
    now: () => nowMs,
  });
};

const accepts = async (verifier: Stage, signer: Stage, { signedAt = T0, verifiedAt = T0 } = {}) => {
  const token = await pod(signer, signedAt).sign(CLAIMS);
  return (await pod(verifier, verifiedAt).verify(token)) !== null;
};

describe('JWT 키 회전 3단계 (deployment.md, T203)', () => {
  const ttlMs = stageConfig('S1').accessTtlMs;
  const documentedWaitMs = ttlMs + 5_000;

  for (const [older, newer] of [
    ['S0', 'S1'],
    ['S1', 'S2'],
    ['S2', 'S3'],
  ] as const) {
    it(`인접 단계 ${older}·${newer}의 Pod는 서로 서명한 토큰을 검증한다`, async () => {
      for (const signer of [older, newer]) {
        for (const verifier of [older, newer]) {
          expect({ signer, verifier, accepted: await accepts(verifier, signer) }).toEqual({ signer, verifier, accepted: true });
        }
      }
    });
  }

  it('대조군: 한 단계를 건너뛴 두 단계가 함께 돌면 한쪽이 다른 쪽 토큰을 거부한다', async () => {
    expect(await accepts('S0', 'S2')).toBe(false);
    expect(await accepts('S3', 'S1')).toBe(false);
  });

  it('2단계 S1이 옛 키로 마지막 서명한 토큰은 TTL + 5초 직전까지 S2만 받고, 그 시각부터 S2도 거부한다', async () => {
    expect(await accepts('S2', 'S1', { verifiedAt: T0 + documentedWaitMs - 1 })).toBe(true);
    expect(await accepts('S3', 'S1', { verifiedAt: T0 + documentedWaitMs - 1 })).toBe(false);
    expect(await accepts('S2', 'S1', { verifiedAt: T0 + documentedWaitMs })).toBe(false);
    expect(await accepts('S3', 'S1', { verifiedAt: T0 + documentedWaitMs })).toBe(false);
  });

  it('서명 시각이 초에 맞지 않아도 서명 후 TTL + 5초가 지나면 S2가 거부한다', async () => {
    for (const offsetMs of [1, 500, 999]) {
      const signedAt = T0 + offsetMs;
      expect({ offsetMs, accepted: await accepts('S2', 'S1', { signedAt, verifiedAt: signedAt + documentedWaitMs }) }).toEqual({
        offsetMs,
        accepted: false,
      });
    }
  });

  it('끝 상태 S3는 옛 키 토큰을 받지 않는다', async () => {
    expect(await accepts('S3', 'S0')).toBe(false);
    expect(await accepts('S3', 'S1')).toBe(false);
  });
});
