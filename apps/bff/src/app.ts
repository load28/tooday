import { trpcServer } from '@hono/trpc-server';
import { SYNC_EVENTS_PATH, TRPC_ENDPOINT } from '@tooday/shared';
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { cors } from 'hono/cors';
import type { AccessTokenService } from '#bff/modules/auth/access-token';
import { requireAuth } from '#bff/modules/auth/middleware';
import type { RefreshTokenStore, UserStore, WebTicketStore } from '#bff/modules/auth/ports';
import type { SessionLivenessDeps } from '#bff/modules/auth/session-liveness';
import { createWebSessionHandler, WEB_SESSION_PATH } from '#bff/modules/auth/web-session';
import type { ProjectStore, TaskStore, TaskSyncReader } from '#bff/modules/task/ports';
import type { UserReader } from '#bff/modules/user/ports';
import type { BffConfig } from '#bff/platform/config';
import type { ConnectionLimiter, SseConnectionRegistry } from '#bff/platform/connection-limiter';
import { errorResponse } from '#bff/platform/http';
import { bffSecureHeaders, cookieOriginGuard, jsonOnlyPost, requestBodyLimit } from '#bff/platform/http-guards';
import { createThrottledWarn } from '#bff/platform/log-throttle';
import type { Logger } from '#bff/platform/logging';
import { createRequestLogger, errorMessage } from '#bff/platform/logging';
import type { RateLimiters } from '#bff/platform/rate-limit/ports';
import type { Readiness } from '#bff/platform/readiness';
import { createEmailHasher } from '#bff/platform/security-events';
import type { SseSlotStore } from '#bff/platform/sse-slots';
import type { SeatTakeoverBus, SessionRevocationBus, SyncBroker } from '#bff/platform/sync-broker';
import { createUserTurns } from '#bff/platform/user-turns';
import { createSyncEventsHandler, reconnectLater } from '#bff/sync-events';
import { COMPRESSED_LIST_PATHS } from '#bff/trpc/compressed-lists';
import { createContextFactory } from '#bff/trpc/context';
import { bffResponseMeta } from '#bff/trpc/response-meta';
import { createAppRouter } from '#bff/trpc/router';

const PREFLIGHT_MAX_AGE_SECONDS = 2 * 60 * 60;

export interface AppDeps {
  config: BffConfig;
  users: UserStore;
  userReader: UserReader;
  refreshTokens: RefreshTokenStore;
  /** T429: 앱 세션이 내는 한 번 쓰는 표 */
  webTickets: WebTicketStore;
  accessTokens: AccessTokenService;
  tasks: TaskStore;
  projects: ProjectStore;
  sync: SyncBroker;
  taskSync: TaskSyncReader;
  logger: Logger;
  /** T051-A: 레이트 리미터(장애 모드별). index.ts가 Redis/메모리 중에서 골라 넣는다. */
  rateLimiters: RateLimiters;
  /** T051-A: SSE 연결 레지스트리. 종료할 때 같은 것을 닫는다. D는 closeAllForUser를 쓴다. */
  sseConnections: ConnectionLimiter;
  /**
   * T052-A: 세션 폐기 브로드캐스트. changePassword·logoutAll·deleteAccount가 해당 사용자 SSE를 즉시 끊는다.
   * Redis가 있으면 모든 인스턴스에서, 없으면 이 인스턴스에서만 끊는다(index.ts는 sync와 같은 브로커를 넣는다).
   */
  revocations: SessionRevocationBus;
  takeovers: SeatTakeoverBus;
  /** T060: 모든 Pod 공유 SSE 슬롯(Redis). null이면 인스턴스 로컬 상한만 쓴다. */
  sseSlots: SseSlotStore | null;
  /** T056: `/ready` 판단. */
  readiness: Readiness;
}

export function createApp(deps: AppDeps) {
  const { logger: log, sseConnections } = deps;
  const hashEmail = createEmailHasher(deps.config);
  const sessionRevocations = withRevocationBroadcast(sseConnections, deps.revocations);
  const readTurns = createUserTurns({
    concurrency: deps.config.readsPerUser,
    maxWaitMs: deps.config.pgTimeouts.statementTimeoutMs,
  });
  const liveness: SessionLivenessDeps = {
    refreshTokens: deps.refreshTokens,
    users: deps.users,
    warnThrottled: createThrottledWarn({ logger: log }),
    retryWindow: deps.config.sessionStoreRetry,
  };
  const app = new Hono();

  if (deps.config.logRequests) {
    app.use('*', createRequestLogger(log));
  }

  // 보안 헤더는 404·413·에러 응답까지 모든 응답에 붙도록 가장 먼저 건다
  app.use('*', bffSecureHeaders(deps.config));

  // 쿠키 인증에는 credentials CORS가 필수
  app.use(
    '*',
    cors({
      origin: deps.config.allowedOrigins,
      credentials: true,
      allowHeaders: ['Content-Type', 'Authorization'],
      // 429 응답의 남은 대기 시간을 웹이 읽을 수 있게 노출
      exposeHeaders: ['Retry-After'],
      maxAge: PREFLIGHT_MAX_AGE_SECONDS,
    }),
  );

  // 경계 방어: 바디 상한 → 쿠키 요청 Origin 검사(CSRF) → tRPC POST는 JSON만
  app.use('*', requestBodyLimit(deps.config));
  app.use('*', cookieOriginGuard(deps.config, log));
  app.use(`${TRPC_ENDPOINT}/*`, jsonOnlyPost());

  app.notFound((c) => errorResponse({ c, status: 404, code: 'NOT_FOUND', message: '요청한 리소스를 찾을 수 없습니다.' }));
  app.onError((error, c) => {
    log.error('unhandled_error', {
      path: c.req.path,
      message: errorMessage(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return errorResponse({ c, status: 500, code: 'INTERNAL_ERROR', message: '서버 오류가 발생했습니다.' });
  });

  // T051-A v1.4: 옛 웹이 auth.logout을 body 없이 호출해도 tRPC JSON 파서가 EOF로 400을 내지 않게,
  // 빈 body를 `{}`로 채운다. `{}`와 `{ refreshToken }`은 그대로 통과한다.
  app.use(`${TRPC_ENDPOINT}/auth.logout`, async (c, next) => {
    if (c.req.method === 'POST') {
      const text = await c.req.raw.clone().text();
      if (text.trim() === '') {
        // Hono 런타임은 bodyCache.text에 Promise<string>을 담지만, 공개 타입은 Body 메서드라 단언이 필요하다
        (c.req.bodyCache as { text?: Promise<string> }).text = Promise.resolve('{}');
      }
    }
    await next();
  });

  app.on('GET', COMPRESSED_LIST_PATHS, compress());

  app.use(
    `${TRPC_ENDPOINT}/*`,
    trpcServer({
      endpoint: TRPC_ENDPOINT,
      router: createAppRouter({
        ...deps,
        hashEmail,
        retryWindow: deps.config.sessionStoreRetry,
        minSupportedAppVersion: deps.config.minSupportedAppVersion,
        webTicketsEnabled: deps.config.webTicketsEnabled,
      }),
      createContext: createContextFactory({ ...deps, ...liveness, sseConnections: sessionRevocations, readTurns }),
      responseMeta: bffResponseMeta,
      // 프로덕션 응답에서는 내부 메시지를 숨기므로(trpc/error-formatter) 원인은 서버 로그에만 남긴다
      onError: ({ error, path }) => {
        if (error.code !== 'INTERNAL_SERVER_ERROR') return;
        log.error('trpc_internal_error', { path, message: error.message, stack: error.stack });
      },
    }),
  );

  // T430: 부작용이 있는 GET의 유일한 예외다. 표 헤더가 CSRF 검사를 대신한다(CLAUDE.md 보안)
  if (deps.config.webTicketsEnabled) {
    app.get(
      WEB_SESSION_PATH,
      createWebSessionHandler({
        config: deps.config,
        webTickets: deps.webTickets,
        refreshTokens: deps.refreshTokens,
        users: deps.users,
        accessTokens: deps.accessTokens,
        rateLimiters: deps.rateLimiters,
        logger: log,
      }),
    );
  }

  app.get(
    SYNC_EVENTS_PATH,
    requireAuth(deps.config, { ...liveness, accessTokens: deps.accessTokens, whenUnverifiable: reconnectLater }),
    createSyncEventsHandler({
      config: deps.config,
      sync: deps.sync,
      connections: sseConnections,
      slots: deps.sseSlots,
      takeovers: deps.takeovers,
      logger: log,
    }),
  );

  // T056: liveness — 프로세스가 응답하는지만 본다. 의존성 장애로 재시작시키지 않는다.
  app.get('/health', (c) => c.json({ status: 'ok' }));
  // T056: readiness — 종료 중이거나 DB에 닿지 못하면 503으로 트래픽에서 빠진다.
  return app.get('/ready', async (c) => {
    const report = await deps.readiness.check();
    c.header('Cache-Control', 'no-store');
    return c.json(report, report.ready ? 200 : 503);
  });
}

/**
 * T052-A: 라우터가 부르는 `ctx.sseConnections.closeAllForUser(userId)`를 "모든 인스턴스에서 끊기"로 넓힌다.
 * 이 인스턴스는 그 자리에서 동기로 끊고(응답 전에), Redis가 있으면 다른 인스턴스에 `revoked` 메시지를 발행한다.
 * 모든 인스턴스는 받은 `revoked`로 자기 레지스트리의 연결을 끊는다. 라우터는 바꾸지 않는다.
 */
export function withRevocationBroadcast(local: SseConnectionRegistry, revocations: SessionRevocationBus): SseConnectionRegistry {
  revocations.onSessionsRevoked((userId) => {
    local.closeAllForUser(userId);
  });
  return {
    closeAllForUser: (userId) => {
      const closed = local.closeAllForUser(userId);
      revocations.publishSessionsRevoked(userId);
      return closed;
    },
  };
}
