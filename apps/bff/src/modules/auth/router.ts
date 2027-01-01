import type {
  AuthResponse,
  ChangePasswordResponse,
  CurrentUserResponse,
  IssueWebTicketResponse,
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
import { TRPCError } from '@trpc/server';
import type { AccessTokenService } from '#bff/modules/auth/access-token';
import { endUserSessions } from '#bff/modules/auth/end-user-sessions';
import { issueVerifiedSession } from '#bff/modules/auth/issue-verified-session';
import { assertPasswordAllowed } from '#bff/modules/auth/password-policy';
import type {
  RefreshToken,
  RefreshTokenStore,
  UserStore,
  VerifiedCredentials,
  VerifiedPassword,
  WebTicketStore,
} from '#bff/modules/auth/ports';
import { renewSession } from '#bff/modules/auth/renew-session';
import { rateLimitIpSubject } from '#bff/platform/client-ip';
import type { SseConnectionRegistry } from '#bff/platform/connection-limiter';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { loginEmailIpSubject } from '#bff/platform/rate-limit/rules';
import { type RetryWindow, retryIdempotent } from '#bff/platform/retry-idempotent';
import type { SessionCutoffEvent } from '#bff/platform/security-events';
import type { TrpcContext } from '#bff/trpc/context';
import { authEntryProcedure, protectedProcedure, publicProcedure, router, sessionProcedure } from '#bff/trpc/init';

export interface AuthRouterDeps {
  users: UserStore;
  /** 조립 계층이 제공하는 현재 사용자 조회. 다른 도메인의 구현에 직접 의존하지 않는다. */
  findUserById(userId: string): Promise<User | null>;
  refreshTokens: RefreshTokenStore;
  /** T429: 앱 세션이 WebView에 웹 세션을 만들 때 쓰는 한 번 쓰는 표 */
  webTickets: WebTicketStore;
  /** T429: 표 발급 스위치. T416(딸린 세션)이 모든 Pod에 배포된 뒤에 켠다 */
  webTicketsEnabled: boolean;
  accessTokens: AccessTokenService;
  /** 이메일 식별자 해시(HMAC) — 로그인 이메일 한도 키와 보안 이벤트 로그의 emailHash (T051) */
  hashEmail(email: string): string;
  retryWindow: RetryWindow;
}

interface SessionOwner {
  userId: string;
  sseConnections: SseConnectionRegistry;
}

type SessionResponder = Pick<TrpcContext, 'isNativeClient' | 'setAuthCookies' | 'securityEvent'>;

function nullIfEmailTaken(error: unknown): null {
  if (error instanceof DomainError && error.code === DOMAIN_ERROR_CODES.EMAIL_TAKEN) return null;
  throw error;
}

export function createAuthRouter({
  users,
  findUserById,
  refreshTokens,
  webTickets,
  webTicketsEnabled,
  accessTokens,
  hashEmail,
  retryWindow,
}: AuthRouterDeps) {
  const tokenPairFor = async ({ userId, sessionId, token }: RefreshToken): Promise<TokenPair> => ({
    accessToken: await accessTokens.sign({ userId, sessionId }),
    refreshToken: token,
  });

  const respondWithSession = async (ctx: SessionResponder, user: User, session: RefreshToken): Promise<AuthResponse> => {
    const tokens = await tokenPairFor(session);
    ctx.setAuthCookies(tokens);
    return ctx.isNativeClient ? { user, ...tokens } : { user };
  };

  const signInWith = async (
    ctx: SessionResponder,
    credentials: VerifiedCredentials | null,
    emailHash: string,
  ): Promise<AuthResponse | null> => {
    const session = credentials && (await issueVerifiedSession({ users, refreshTokens, verified: credentials.verified }));
    if (!credentials || !session) return null;
    ctx.securityEvent('auth_login_succeeded', { userId: credentials.user.id, emailHash });
    return respondWithSession(ctx, credentials.user, session);
  };

  // 비밀번호 재확인 공통(T051 D) — 한도(사용자당 5회/15분) 먼저, 그다음 비밀번호 검증.
  // 한도를 먼저 세므로 틀린 시도·맞는 시도 모두 차감된다(대입 시도 상한이 정확히 5회).
  const reauthenticate = async (
    ctx: { userId: string; rateLimit: (rule: 'reauthUser', subject: string, path: string, userId: string) => Promise<void> },
    password: string,
    path: string,
  ): Promise<VerifiedPassword> => {
    // A의 리미터(Redis가 있으면 Redis, 장애 시 메모리). 넘으면 Retry-After와 함께 429.
    await ctx.rateLimit('reauthUser', ctx.userId, path, ctx.userId);
    const verified = await users.verifyPasswordById({ userId: ctx.userId, password });
    if (!verified) throw new DomainError(DOMAIN_ERROR_CODES.INVALID_PASSWORD);
    return verified;
  };

  const revokeSessions = async ({ userId, sseConnections }: SessionOwner): Promise<void> => {
    try {
      await retryIdempotent(() => refreshTokens.revokeAllForUser(userId), retryWindow);
    } finally {
      sseConnections.closeAllForUser(userId);
    }
  };

  const endAllSessions = async (ctx: SessionOwner & { requestId: string | null }, event: SessionCutoffEvent): Promise<void> =>
    endUserSessions({
      users,
      revokeSessions: () => revokeSessions(ctx),
      userId: ctx.userId,
      event,
      requestId: ctx.requestId,
    });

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
      // 흔한 비밀번호·이메일 로컬파트와 같은 비밀번호는 해시 전에 거른다(T052 A)
      assertPasswordAllowed({ password: input.password, email: input.email });
      const emailHash = hashEmail(input.email);
      const created = await users.create({ ...input, requestId: ctx.requestId }).catch(nullIfEmailTaken);
      if (created) {
        ctx.securityEvent('auth_signup', { userId: created.id, emailHash });
        return respondWithSession(ctx, created, await refreshTokens.issue(created.id));
      }
      const resumed = await signInWith(ctx, await users.verifySignup(input), emailHash);
      if (!resumed) throw new DomainError(DOMAIN_ERROR_CODES.EMAIL_TAKEN);
      return resumed;
    }),

    // IP당 20/분 + (이메일,IP) 쌍 10/15분 + 이메일 단독 100/15분 — 하나라도 넘으면 429 (스펙 v1.5).
    login: authEntryProcedure.input(loginRequestSchema).mutation(async ({ ctx, input }): Promise<AuthResponse> => {
      const emailHash = hashEmail(input.email);
      const ipSubject = rateLimitIpSubject(ctx.clientIp);
      await ctx.rateLimit('loginIp', ipSubject, 'auth.login');
      await ctx.rateLimit('loginEmailIp', loginEmailIpSubject(emailHash, ctx.clientIp), 'auth.login');
      await ctx.rateLimit('loginEmail', emailHash, 'auth.login');
      const signedIn = await signInWith(ctx, await users.verifyCredentials(input), emailHash);
      if (signedIn) return signedIn;
      ctx.securityEvent('auth_login_failed', { emailHash });
      throw new DomainError(DOMAIN_ERROR_CODES.INVALID_CREDENTIALS);
    }),

    // 액세스 만료 시 재발급 경로 — 리프레시를 회전(idle 슬라이딩 + absolute 캡)한다.
    // 웹은 리프레시 쿠키로, 네이티브 브릿지는 body로 토큰을 넘긴다.
    // T051 v1.2: 토큰은 `X-Client: native` 요청에만 본문으로 돌려주고, 웹은 쿠키만 받는다.
    refresh: authEntryProcedure.input(refreshRequestSchema).mutation(async ({ ctx, input }): Promise<RefreshResponse> => {
      await ctx.rateLimit('refreshIp', rateLimitIpSubject(ctx.clientIp), 'auth.refresh');
      const presented = input.refreshToken ?? ctx.refreshToken;
      const refreshKey = input.refreshKey ?? crypto.randomUUID();
      const onReuseDetected = ({ userId }: { userId: string }) => ctx.securityEvent('auth_refresh_reuse_detected', { userId });
      const session = presented
        ? await retryIdempotent(() => renewSession({ users, refreshTokens, presented, refreshKey, onReuseDetected }), retryWindow)
        : null;
      if (!session) {
        ctx.clearAuthCookies();
        throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED);
      }
      const tokens = await tokenPairFor(session);
      ctx.setAuthCookies(tokens);
      return ctx.isNativeClient ? { ok: true, ...tokens } : { ok: true };
    }),

    // T051-A: 액세스가 만료돼도 로그아웃은 돼야 하므로 publicProcedure. 웹은 리프레시 쿠키,
    // 네이티브(Bearer)는 body의 refreshToken으로 서버 세션을 폐기한다. 폐기할 토큰이 없으면 쿠키만 지운다.
    logout: publicProcedure.input(logoutRequestSchema).mutation(async ({ ctx, input }) => {
      const presented = ctx.refreshToken ?? input?.refreshToken;
      if (presented) {
        await retryIdempotent(() => refreshTokens.revoke(presented), retryWindow);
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
        const verified = await reauthenticate(ctx, input.currentPassword, 'auth.changePassword');
        if (input.newPassword === input.currentPassword) {
          throw new DomainError(DOMAIN_ERROR_CODES.PASSWORD_UNCHANGED);
        }
        // T052 A: 새 비밀번호도 가입과 같은 정책 — 이메일은 현재 사용자 프로필에서 읽는다
        const current = await findUserById(ctx.userId);
        assertPasswordAllowed({ password: input.newPassword, email: current?.email ?? null });
        // 절삭한 시각을 비밀번호와 함께 저장한 뒤 새 토큰을 발급한다 — 같은 초의 새 쌍은 iat >= cutoff 이라 유효
        const replaced = await users.replacePassword({ verified, newPassword: input.newPassword, requestId: ctx.requestId });
        if (!replaced) throw new DomainError(DOMAIN_ERROR_CODES.INVALID_PASSWORD);
        await revokeSessions(ctx);
        ctx.securityEvent('auth_password_changed', { userId: ctx.userId });
        const session = await issueVerifiedSession({ users, refreshTokens, verified: replaced.verified });
        if (!session) {
          ctx.clearAuthCookies();
          throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED);
        }
        const tokens = await tokenPairFor(session);
        ctx.setAuthCookies(tokens);
        return ctx.isNativeClient ? { ok: true, tokens } : { ok: true };
      }),

    /**
     * T429: 앱 세션이 WebView에 웹 세션을 만들 표를 받는다. 앱(`X-Client: native`)이 Bearer로 보낸 앱 세션만 받는다.
     * 쿠키로 온 브라우저 세션은 받지 못한다(표가 웹의 JS에 닿지 않게). 표 값은 로그와 보안 이벤트에 남기지 않는다.
     */
    issueWebTicket: protectedProcedure.mutation(async ({ ctx }): Promise<IssueWebTicketResponse> => {
      if (!webTicketsEnabled) throw new TRPCError({ code: 'NOT_FOUND' });
      if (!ctx.isNativeClient || ctx.accessCredentialSource !== 'bearer') throw new TRPCError({ code: 'FORBIDDEN' });
      await ctx.rateLimit('webTicketUser', ctx.userId, 'auth.issueWebTicket', ctx.userId);
      const { sessionId } = await ctx.session();
      if (sessionId === null) throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED);
      const ticket = await webTickets.issue(sessionId);
      ctx.securityEvent('auth_web_ticket_issued', { userId: ctx.userId });
      return { ticket };
    }),

    /** 모든 기기에서 로그아웃 — 이 사용자의 리프레시 토큰(세션) 전부 폐기 + 이 기기 쿠키 제거 */
    logoutAll: protectedProcedure.mutation(async ({ ctx }): Promise<OkResponse> => {
      await endAllSessions(ctx, 'auth_logout_all');
      ctx.clearAuthCookies();
      ctx.securityEvent('auth_logout_all', { userId: ctx.userId });
      return { ok: true };
    }),

    /**
     * 계정 삭제 — 비밀번호 재확인 → 세션 전부 폐기 → users 행 삭제(태스크·프로젝트 cascade) → 쿠키 제거.
     * 세션을 먼저 폐기해 삭제 도중 실패해도 탈취 세션이 남지 않게 한다. 남은 액세스 토큰은 라이브니스로 401.
     */
    deleteAccount: protectedProcedure.input(deleteAccountRequestSchema).mutation(async ({ ctx, input }): Promise<OkResponse> => {
      const verified = await reauthenticate(ctx, input.password, 'auth.deleteAccount');
      await endAllSessions(ctx, 'auth_account_delete_started');
      const deleted = await users.deleteAccount({ verified, requestId: ctx.requestId });
      if (!deleted) throw new DomainError(DOMAIN_ERROR_CODES.INVALID_PASSWORD);
      ctx.clearAuthCookies();
      // 삭제 뒤에도 userId만 남긴다(이메일 등 개인정보는 남기지 않는다)
      ctx.securityEvent('auth_account_deleted', { userId: ctx.userId });
      return { ok: true };
    }),
  });
}
