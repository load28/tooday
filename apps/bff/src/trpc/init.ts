import { initTRPC, TRPCError } from '@trpc/server';
import { rateLimitIpSubject } from '#bff/platform/client-ip';
import type { DomainErrorCode } from '#bff/platform/errors';
import { DOMAIN_ERROR_CODES, DomainError, findDomainError } from '#bff/platform/errors';
import { isExemptFromAnonymousLimit } from '#bff/platform/rate-limit/rules';
import type { RequestSession, TrpcContext } from '#bff/trpc/context';
import { formatTrpcError, isProductionEnv } from '#bff/trpc/error-formatter';

const t = initTRPC.context<TrpcContext>().create({ isDev: !isProductionEnv(), errorFormatter: formatTrpcError });

const TRPC_CODE_BY_DOMAIN_CODE = {
  // T051-A: 레이트 리밋 → HTTP 429 (Retry-After는 컨텍스트의 rateLimit이 응답 헤더에 싣는다)
  [DOMAIN_ERROR_CODES.RATE_LIMITED]: 'TOO_MANY_REQUESTS',
  [DOMAIN_ERROR_CODES.EMAIL_TAKEN]: 'CONFLICT',
  [DOMAIN_ERROR_CODES.INVALID_CREDENTIALS]: 'UNAUTHORIZED',
  [DOMAIN_ERROR_CODES.UNAUTHENTICATED]: 'UNAUTHORIZED',
  [DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED]: 'CONFLICT',
  [DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND]: 'NOT_FOUND',
  [DOMAIN_ERROR_CODES.TASK_NOT_FOUND]: 'NOT_FOUND',
  [DOMAIN_ERROR_CODES.QUOTA_EXCEEDED]: 'UNPROCESSABLE_CONTENT', // T051 C — 사용자별 쿼터, HTTP 422
  // T051 D — 재확인 비밀번호 불일치는 403(세션은 유지되므로 401이 아님)
  [DOMAIN_ERROR_CODES.INVALID_PASSWORD]: 'FORBIDDEN',
  [DOMAIN_ERROR_CODES.PASSWORD_UNCHANGED]: 'UNPROCESSABLE_CONTENT',
  // T052 C — argon2 대기열 초과와 한 사용자의 쓰기·조회 차례를 오래 기다린 것(T284·T289), 세션을 확인하지 못한 것(T293)은 503(Retry-After는 trpc/response-meta가 싣는다)
  [DOMAIN_ERROR_CODES.SERVER_BUSY]: 'SERVICE_UNAVAILABLE',
  [DOMAIN_ERROR_CODES.PASSWORD_TOO_COMMON]: 'UNPROCESSABLE_CONTENT',
  // T052 C — 정리된 tombstone보다 이른 커서는 412(웹은 스냅샷 재동기화)
  [DOMAIN_ERROR_CODES.SYNC_CURSOR_EXPIRED]: 'PRECONDITION_FAILED',
  [DOMAIN_ERROR_CODES.ACCOUNT_CHANGED]: 'CONFLICT',
} as const satisfies Record<DomainErrorCode, TRPCError['code']>;

/** DomainError를 tRPC 에러(HTTP 상태)로 변환하는 유일한 지점 */
const domainErrorMapper = t.middleware(async ({ next, signal }) => {
  const result = await next();
  if (!result.ok) {
    if (signal?.aborted && result.error.cause === signal.reason) {
      throw new TRPCError({ code: 'CLIENT_CLOSED_REQUEST', cause: signal.reason });
    }
    const domainError = findDomainError(result.error);
    if (domainError) {
      throw new TRPCError({
        code: TRPC_CODE_BY_DOMAIN_CODE[domainError.code],
        message: domainError.message,
        cause: domainError,
      });
    }
  }
  return result;
});

// ── T051-A 전역 레이트 리밋 ──
/**
 * 그 외 tRPC 전체 한도: 인증 사용자는 userId당, 익명은 IP당. 세션을 확인하지 않는 프로시저는 서명된 토큰이 있으면
 * 그 userId로 따로 센다 — 같은 IP의 다른 사람이나 폐기된 토큰을 쥔 사람이 인증 사용자의 한도를 쓰지 못한다.
 * 익명 IP 한도는 SSR이 서버 IP 하나로 부르는 pub.*·auth.getCurrentUser에는 걸지 않는다(스펙 v1.1).
 */
const withoutSession = t.middleware(async ({ ctx, path, next }) => {
  if (!isExemptFromAnonymousLimit(path)) {
    const userId = await ctx.signedUserId();
    await ctx.rateLimit('trpcAnon', userId ?? rateLimitIpSubject(ctx.clientIp), path, userId);
  }
  return next();
});

const withSession = t.middleware(async ({ ctx, path, next }) => {
  const session = await ctx.session();
  if (session.userId) {
    await ctx.rateLimit('trpcUser', session.userId, path, session.userId);
  } else if (!isExemptFromAnonymousLimit(path)) {
    await ctx.rateLimit('trpcAnon', rateLimitIpSubject(ctx.clientIp), path);
  }
  return next({ ctx: session });
});

export const router = t.router;

/**
 * 자체 한도가 있는 인증 진입점(login·signup·refresh) 전용 — 전역 한도 대신 리졸버가
 * 규칙별 한도(IP·이메일)를 직접 건다. 그 외 프로시저는 publicProcedure(전역 한도 포함)를 쓴다.
 */
export const authEntryProcedure = t.procedure.use(domainErrorMapper);

export const publicProcedure = t.procedure.use(domainErrorMapper).use(withoutSession);

const checkedProcedure = t.procedure.use(domainErrorMapper).use(withSession);

const noLiveSessionError = ({ unverifiable }: RequestSession): DomainError =>
  new DomainError(unverifiable ? DOMAIN_ERROR_CODES.SERVER_BUSY : DOMAIN_ERROR_CODES.UNAUTHENTICATED);

export const protectedProcedure = checkedProcedure.use(({ ctx, type, next, signal }) => {
  const { userId, sessionId, accountChanged, readTurns } = ctx;
  if (!userId || !sessionId) throw noLiveSessionError(ctx);
  if (accountChanged) throw new DomainError(DOMAIN_ERROR_CODES.ACCOUNT_CHANGED);
  const proceed = () => next({ ctx: { userId, sessionId } });
  return type === 'query' ? readTurns.run(userId, proceed, signal) : proceed();
});

/**
 * 세션 프로브 — "너 누구냐"를 인증 강제 없이 묻는다. 무효 자격증명(만료·폐기)은
 * 401, 확인하지 못한 세션은 503으로 거르되, 자격증명이 아예 없으면(익명) userId=null로 통과시킨다. 그래서 리졸버의
 * `!ctx.userId`는 "무효"가 아니라 "익명"만 뜻한다. 응답이 요청자에 따라 달라지므로
 * pub.*(공유 캐시)로 두면 안 되고 private 네임스페이스에서만 쓴다.
 */
export const sessionProcedure = checkedProcedure.use(({ ctx, next }) => {
  if (!ctx.userId && ctx.hasCredential) throw noLiveSessionError(ctx);
  return next();
});
