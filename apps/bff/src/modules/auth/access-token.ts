import { sign, verify } from 'hono/jwt';
import type { SecretsConfig } from '#bff/platform/config/secrets';
import type { SessionConfig } from '#bff/platform/config/session';

export interface AccessTokenClaims {
  userId: string;
  /** 세션 식별자(OIDC `sid` 클레임) — 세션 라이브니스 체크의 키 */
  sessionId: string;
  /** 발급 시각(unix 초). sessions_valid_after 비교에 쓴다. 배포 전 토큰은 없을 수 있다 */
  iat?: number;
}

/**
 * 액세스 토큰(무상태 JWT) 발급·검증. 서명·만료 검증만으로 신원(userId)과 세션(sid)을
 * 얻는다 — 저장소를 타지 않는다. 즉시 무효화는 이 검증 뒤 세션 라이브니스 체크로 얹는다
 * (JWT 자체는 만료 전까지 유효하므로).
 */
export interface AccessTokenService {
  sign(claims: AccessTokenClaims): Promise<string>;
  /** 서명·만료가 유효하면 클레임(userId+sid), 아니면 null */
  verify(token: string): Promise<AccessTokenClaims | null>;
}

const ALG = 'HS256';

/**
 * T064: Pod 사이 시계 오차 허용(초). hono `verify`는 `now < iat`를 오차 없이 거절한다 — Pod A가 11.02초에
 * 발급(iat=11)한 토큰을 시계가 10.98초인 Pod B가 받으면 401이 나고, 클라이언트가 refresh를 연쇄한다.
 * 그래서 hono의 시간 검사를 끄고 여기서 같은 검사를 오차를 두고 한다.
 */
export const DEFAULT_CLOCK_SKEW_SECONDS = 5;

/**
 * - jwtSecret: 현재 서명 키. 발급은 항상 이 키로 한다.
 * - jwtSecretPrevious: 키 회전(T051 D) 중 이전 키 — 검증에만 쓴다. 회전 후 액세스 TTL(기본 15분)이
 *   지나면 이전 키로 서명된 토큰은 모두 만료되므로 그때 env에서 지운다.
 */
export function createAccessTokenService(
  {
    jwtSecret,
    jwtSecretPrevious,
    accessTtlMs,
  }: Pick<SecretsConfig & SessionConfig, 'jwtSecret' | 'jwtSecretPrevious' | 'accessTtlMs'>,
  {
    clockSkewSeconds = DEFAULT_CLOCK_SKEW_SECONDS,
    now = () => Date.now(),
  }: {
    /** T064: 시계 오차 허용(초) */
    clockSkewSeconds?: number;
    /** 테스트용 시계 */
    now?: () => number;
  } = {},
): AccessTokenService {
  const verificationKeys = jwtSecretPrevious && jwtSecretPrevious !== jwtSecret ? [jwtSecret, jwtSecretPrevious] : [jwtSecret];
  return {
    async sign({ userId, sessionId }: AccessTokenClaims): Promise<string> {
      const issuedMs = now();
      const iat = Math.floor(issuedMs / 1000);
      return sign({ sub: userId, sid: sessionId, iat, exp: Math.floor((issuedMs + accessTtlMs) / 1000) }, jwtSecret, ALG);
    },
    async verify(token: string): Promise<AccessTokenClaims | null> {
      for (const key of verificationKeys) {
        try {
          // hono/jwt는 서명·alg만 검증한다. 시간(exp·iat·nbf)은 오차를 두고 아래에서 본다(T064).
          const payload = await verify(token, key, { alg: ALG, exp: false, iat: false, nbf: false });
          const nowSeconds = Math.floor(now() / 1000);
          // exp는 필수다 — 없거나 (오차를 넘겨) 지났으면 무효
          if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp + clockSkewSeconds <= nowSeconds) {
            return null;
          }
          // 오차보다 먼 미래에 발급·활성화된 토큰은 무효
          if (payload.iat !== undefined && (typeof payload.iat !== 'number' || payload.iat > nowSeconds + clockSkewSeconds)) {
            return null;
          }
          if (payload.nbf !== undefined && (typeof payload.nbf !== 'number' || payload.nbf > nowSeconds + clockSkewSeconds)) {
            return null;
          }
          if (typeof payload.sub === 'string' && typeof payload.sid === 'string') {
            return {
              userId: payload.sub,
              sessionId: payload.sid,
              iat: typeof payload.iat === 'number' ? payload.iat : undefined,
            };
          }
          return null;
        } catch {
          // 다음 키(이전 키)로 재시도 — 둘 다 실패하면 null
        }
      }
      return null;
    },
  };
}
