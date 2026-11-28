import type { AccessTokenService } from '@bff/modules/auth/access-token';
import type { RefreshTokenStore, UserStore } from '@bff/modules/auth/ports';
import {
  createMemoryReauthLimiter,
  REAUTH_LIMIT,
  REAUTH_WINDOW_MS,
  type ReauthRateLimiter,
  reauthKey,
} from '@bff/modules/auth/reauth-limiter';
import { currentSessionCutoffSeconds, isIssuedBeforeCutoff } from '@bff/modules/auth/session-cutoff';
import { rateLimitIpSubject } from '@bff/platform/client-ip';
import { DOMAIN_ERROR_CODES, DomainError } from '@bff/platform/errors';
import { loginEmailIpSubject } from '@bff/platform/rate-limit/rules';
import { authEntryProcedure, protectedProcedure, publicProcedure, router, sessionProcedure } from '@bff/trpc/init';
import type {
  AuthResponse,
  ChangePasswordResponse,
  CurrentUserResponse,
  OkResponse,
  RefreshResponse,
  TokenPair,
  User,
} from '@tooday/shared';
import {
  changePasswordRequestSchema,
  deleteAccountRequestSchema,
  loginRequestSchema,
  logoutRequestSchema,
  refreshRequestSchema,
  signupRequestSchema,
} from '@tooday/shared';

export interface AuthRouterDeps {
  users: UserStore;
  /** 조립 계층이 제공하는 현재 사용자 조회. 다른 도메인의 구현에 직접 의존하지 않는다. */
  findUserById(userId: string): Promise<User | null>;
  refreshTokens: RefreshTokenStore;
  accessTokens: AccessTokenService;
  /** 이메일 식별자 해시(HMAC) — 로그인 이메일 한도 키와 보안 이벤트 로그의 emailHash (T051) */
  hashEmail(email: string): string;
  /** 비밀번호 재확인 한도(T051 D) — 미주입 시 인스턴스 메모리 리미터. 후속으로 A의 리미터를 주입한다 */
  reauthLimiter?: ReauthRateLimiter;
  /**
   * 사용자의 세션을 전부 폐기한 직후 호출되는 훅(changePassword·logoutAll·deleteAccount).
   * TODO(T051 D, v1.6): A(PR #58)의 SSE 연결 레지스트리가 통합되면 여기에 그 사용자의 열린 SSE 연결을
   * 이 인스턴스에서 즉시 종료하는 호출을 연결한다. 레지스트리를 D에서 중복 구현하지 않으려고 훅만 둔다.
   * 다른 인스턴스의 연결은 A의 15분 수명으로 "완화".
   */
  onUserSessionsRevoked?: (userId: string) => void;
}

export function createAuthRouter({
  users,
  findUserById,
  refreshTokens,
  accessTokens,
  hashEmail,
  reauthLimiter = createMemoryReauthLimiter(),
  onUserSessionsRevoked = () => {},
}: AuthRouterDeps) {
  // 로그인/회원가입 공통 — 세션(리프레시) 발급 + 그 세션의 sid로 액세스 서명.
  const issueTokens = async (userId: string): Promise<TokenPair> => {
    const refresh = await refreshTokens.issue(userId);
    return {
      accessToken: await accessTokens.sign({ userId, sessionId: refresh.sessionId }),
      refreshToken: refresh.token,
    };
  };

  // 비밀번호 재확인 공통(T051 D) — 한도(사용자당 5회/15분) 먼저, 그다음 비밀번호 검증.
  // 한도를 먼저 세므로 틀린 시도·맞는 시도 모두 차감된다(대입 시도 상한이 정확히 5회).
  const reauthenticate = async (userId: string, password: string): Promise<void> => {
    const { allowed } = await reauthLimiter.hit(reauthKey(userId), REAUTH_LIMIT, REAUTH_WINDOW_MS);
    if (!allowed) {
      throw new DomainError(DOMAIN_ERROR_CODES.RATE_LIMITED);
    }
    if (!(await users.verifyPasswordById({ userId, password }))) {
      throw new DomainError(DOMAIN_ERROR_CODES.INVALID_PASSWORD);
    }
  };

  return router({
    // 세션 프로브 — 게이트(회원가입/로그인 포함)가 매 진입마다 부른다. 무효 자격증명
    // (만료·폐기) → 401은 sessionProcedure가 거르므로, 여기서 userId가 null이면 자격증명이
    // 아예 없는 익명이다. 익명은 401 에러가 아니라 200 + user:null로 돌려 캐시·dehydrate에
    // 성공으로 남게 한다(재요청 폭주 제거).
    getCurrentUser: sessionProcedure.query(async ({ ctx }): Promise<CurrentUserResponse> => {
      if (!ctx.userId) {
        return { user: null };
      }
      // 액세스 JWT는 userId만 담으므로 전체 프로필은 여기서 지연 조회한다(핫패스가 아니라 허용).
      const user = await findUserById(ctx.userId);
      if (!user) {
        throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED);
      }
      return { user };
    }),

    // T051-A: 가입·로그인·리프레시는 전역 한도 대신 규칙별 한도를 건다(authEntryProcedure).
    // 한도 검사는 argon2 해시·DB 조회보다 먼저 — 남용 요청이 비싼 작업에 닿지 않게 한다.
    signup: authEntryProcedure.input(signupRequestSchema).mutation(async ({ ctx, input }): Promise<AuthResponse> => {
      await ctx.rateLimit('signupIp', rateLimitIpSubject(ctx.clientIp), 'auth.signup');
      const user = await users.create(input);
      ctx.securityEvent('auth_signup', { userId: user.id, emailHash: hashEmail(input.email) });
      const tokens = await issueTokens(user.id);
      ctx.setAuthCookies(tokens);
      return ctx.isNativeClient ? { user, ...tokens } : { user };
    }),

    // IP당 20/분 + (이메일,IP) 쌍 10/15분 + 이메일 단독 100/15분 — 하나라도 넘으면 429 (스펙 v1.5).
    login: authEntryProcedure.input(loginRequestSchema).mutation(async ({ ctx, input }): Promise<AuthResponse> => {
      const emailHash = hashEmail(input.email);
      const ipSubject = rateLimitIpSubject(ctx.clientIp);
      await ctx.rateLimit('loginIp', ipSubject, 'auth.login');
      await ctx.rateLimit('loginEmailIp', loginEmailIpSubject(emailHash, ctx.clientIp), 'auth.login');
      await ctx.rateLimit('loginEmail', emailHash, 'auth.login');
      const user = await users.verifyCredentials(input);
      if (!user) {
        ctx.securityEvent('auth_login_failed', { emailHash });
        throw new DomainError(DOMAIN_ERROR_CODES.INVALID_CREDENTIALS);
      }
      ctx.securityEvent('auth_login_succeeded', { userId: user.id, emailHash });
      const tokens = await issueTokens(user.id);
      ctx.setAuthCookies(tokens);
      return ctx.isNativeClient ? { user, ...tokens } : { user };
    }),

    // 액세스 만료 시 재발급 경로 — 리프레시를 회전(idle 슬라이딩 + absolute 캡)한다.
    // 웹은 리프레시 쿠키로, 네이티브 브릿지는 body로 토큰을 넘긴다.
    // T051 v1.2: 토큰은 `X-Client: native` 요청에만 본문으로 돌려주고, 웹은 쿠키만 받는다.
    refresh: authEntryProcedure.input(refreshRequestSchema).mutation(async ({ ctx, input }): Promise<RefreshResponse> => {
      await ctx.rateLimit('refreshIp', rateLimitIpSubject(ctx.clientIp), 'auth.refresh');
      const presented = input.refreshToken ?? ctx.refreshToken;
      const rotated = presented
        ? await refreshTokens.rotate(presented, {
            onReuseDetected: ({ userId }) => ctx.securityEvent('auth_refresh_reuse_detected', { userId }),
          })
        : null;
      if (!rotated) {
        ctx.clearAuthCookies();
        throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED);
      }
      // 세션 패밀리 생성 시각이 sessions_valid_after보다 이르면 거부 (인덱스에 없어 폐기되지 않은 토큰 포함)
      const cutoff = await users.getSessionCutoff(rotated.userId);
      if (!cutoff.exists || isIssuedBeforeCutoff(Math.floor(rotated.sessionCreatedAt / 1000), cutoff.validAfterSeconds)) {
        await refreshTokens.revoke(rotated.token);
        ctx.clearAuthCookies();
        throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED);
      }
      const tokens: TokenPair = {
        accessToken: await accessTokens.sign({ userId: rotated.userId, sessionId: rotated.sessionId }),
        refreshToken: rotated.token,
      };
      ctx.setAuthCookies(tokens);
      return ctx.isNativeClient ? { ok: true, ...tokens } : { ok: true };
    }),

    // T051-A: 액세스가 만료돼도 로그아웃은 돼야 하므로 publicProcedure. 웹은 리프레시 쿠키,
    // 네이티브(Bearer)는 body의 refreshToken으로 서버 세션을 폐기한다. 폐기할 토큰이 없으면 쿠키만 지운다.
    logout: publicProcedure.input(logoutRequestSchema).mutation(async ({ ctx, input }) => {
      const presented = ctx.refreshToken ?? input?.refreshToken;
      if (presented) {
        await refreshTokens.revoke(presented);
      }
      ctx.clearAuthCookies();
      return { ok: true };
    }),

    // ── 계정 보호 (T051 D) ──────────────────────────────────────────────

    /**
     * 비밀번호 변경 — 현재 비밀번호 재확인 → 교체 → 이 사용자의 모든 세션 폐기 → 이 기기에 새 토큰 쌍.
     * 탈취된 다른 기기의 리프레시·액세스는 세션 라이브니스로 즉시 401이 된다.
     */
    changePassword: protectedProcedure
      .input(changePasswordRequestSchema)
      .mutation(async ({ ctx, input }): Promise<ChangePasswordResponse> => {
        await reauthenticate(ctx.userId, input.currentPassword);
        if (input.newPassword === input.currentPassword) {
          throw new DomainError(DOMAIN_ERROR_CODES.PASSWORD_UNCHANGED);
        }
        await users.updatePassword({ userId: ctx.userId, newPassword: input.newPassword });
        // 절삭한 시각을 먼저 찍고 새 토큰을 발급한다 — 같은 초의 새 쌍은 iat >= cutoff 이라 유효
        await users.setSessionsValidAfter(ctx.userId, currentSessionCutoffSeconds());
        await refreshTokens.revokeAllForUser(ctx.userId);
        onUserSessionsRevoked(ctx.userId);
        const tokens = await issueTokens(ctx.userId);
        ctx.setAuthCookies(tokens);
        ctx.securityEvent('auth_password_changed', { userId: ctx.userId });
        return ctx.isNativeClient ? { ok: true, tokens } : { ok: true };
      }),

    /** 모든 기기에서 로그아웃 — 이 사용자의 리프레시 토큰(세션) 전부 폐기 + 이 기기 쿠키 제거 */
    logoutAll: protectedProcedure.mutation(async ({ ctx }): Promise<OkResponse> => {
      await users.setSessionsValidAfter(ctx.userId, currentSessionCutoffSeconds());
      await refreshTokens.revokeAllForUser(ctx.userId);
      onUserSessionsRevoked(ctx.userId);
      ctx.clearAuthCookies();
      ctx.securityEvent('auth_logout_all', { userId: ctx.userId });
      return { ok: true };
    }),

    /**
     * 계정 삭제 — 비밀번호 재확인 → 세션 전부 폐기 → users 행 삭제(태스크·프로젝트 cascade) → 쿠키 제거.
     * 세션을 먼저 폐기해 삭제 도중 실패해도 탈취 세션이 남지 않게 한다. 남은 액세스 토큰은 라이브니스로 401.
     */
    deleteAccount: protectedProcedure.input(deleteAccountRequestSchema).mutation(async ({ ctx, input }): Promise<OkResponse> => {
      await reauthenticate(ctx.userId, input.password);
      await refreshTokens.revokeAllForUser(ctx.userId);
      onUserSessionsRevoked(ctx.userId);
      await users.deleteById(ctx.userId);
      ctx.clearAuthCookies();
      // 삭제 뒤에도 userId만 남긴다(이메일 등 개인정보는 남기지 않는다)
      ctx.securityEvent('auth_account_deleted', { userId: ctx.userId });
      return { ok: true };
    }),
  });
}
