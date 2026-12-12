import { trpcServer } from '@hono/trpc-server';
import { SYNC_CHANGE_EVENT, SYNC_EVENTS_PATH, TRPC_ENDPOINT } from '@tooday/shared';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { streamSSE } from 'hono/streaming';
import type { AccessTokenService } from '#bff/modules/auth/access-token';
import { requireAuth } from '#bff/modules/auth/middleware';
import type { RefreshTokenStore, UserStore } from '#bff/modules/auth/ports';
import type { ProjectStore, TaskStore, TaskSyncReader } from '#bff/modules/task/ports';
import type { UserReader } from '#bff/modules/user/ports';
import { getClientIp } from '#bff/platform/client-ip';
import type { BffConfig } from '#bff/platform/config';
import { ConnectionLimiter, type SseConnectionRegistry } from '#bff/platform/connection-limiter';
import { DOMAIN_ERROR_CODES, domainErrorMessage } from '#bff/platform/errors';
import { errorResponse } from '#bff/platform/http';
import { bffSecureHeaders, cookieOriginGuard, jsonOnlyPost, requestBodyLimit } from '#bff/platform/http-guards';
import type { Logger } from '#bff/platform/logging';
import { createLogger, createRequestLogger } from '#bff/platform/logging';
import type { RateLimiters } from '#bff/platform/rate-limit/ports';
import type { Readiness } from '#bff/platform/readiness';
import { createEmailHasher, logSecurityEvent, requestIdOf } from '#bff/platform/security-events';
import type { SseSlotStore } from '#bff/platform/sse-slots';
import type { SessionRevocationBus, SyncBroker } from '#bff/platform/sync-broker';
import { createContextFactory } from '#bff/trpc/context';
import { bffResponseMeta } from '#bff/trpc/response-meta';
import { createAppRouter } from '#bff/trpc/router';

export interface AppDeps {
  config: BffConfig;
  users: UserStore;
  userReader: UserReader;
  refreshTokens: RefreshTokenStore;
  accessTokens: AccessTokenService;
  tasks: TaskStore;
  projects: ProjectStore;
  sync: SyncBroker;
  taskSync: TaskSyncReader;
  logger?: Logger;
  /** T051-A: 레이트 리미터(장애 모드별). index.ts가 Redis/메모리 중에서 골라 넣는다. */
  rateLimiters: RateLimiters;
  /** T051-A: SSE 연결 레지스트리. 미지정이면 createApp이 만든다. D는 closeAllForUser를 쓴다. */
  sseConnections?: ConnectionLimiter;
  /**
   * T052-A: 세션 폐기 브로드캐스트. 주면 changePassword·logoutAll·deleteAccount가 모든 인스턴스의
   * 해당 사용자 SSE를 즉시 끊는다(index.ts는 sync와 같은 브로커를 넣는다). 없으면 이 인스턴스만 끊는다.
   */
  revocations?: SessionRevocationBus;
  /** T060: 모든 Pod 공유 SSE 슬롯(Redis). 없으면 인스턴스 로컬 상한만 쓴다. */
  sseSlots?: SseSlotStore;
  /** T056: `/ready` 판단. 없으면 항상 준비됨(테스트). */
  readiness?: Readiness;
}

/** SSE 동시 연결 상한 초과 시 Retry-After(초) — 기존 연결이 끊기길 기다리라는 힌트 */
export const SSE_LIMIT_RETRY_AFTER_SECONDS = 30;
const SSE_PING_INTERVAL_MS = 25_000;
const SSE_RECONNECT_MIN_MS = 1000;
const SSE_RECONNECT_SPREAD_MS = 4000;
const SSE_LIFETIME_JITTER_RATIO = 0.1;

export function createApp(deps: AppDeps) {
  const log = deps.logger ?? createLogger(deps.config.logFormat);
  const hashEmail = createEmailHasher(deps.config.emailHashSecret);
  const sseConnections = deps.sseConnections ?? new ConnectionLimiter(deps.config.sseMaxConnectionsPerUser);
  const sessionRevocations = withRevocationBroadcast(sseConnections, deps.revocations);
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
      message: error instanceof Error ? error.message : String(error),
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

  app.use(
    `${TRPC_ENDPOINT}/*`,
    trpcServer({
      endpoint: TRPC_ENDPOINT,
      router: createAppRouter({ ...deps, hashEmail }),
      createContext: createContextFactory({ ...deps, logger: log, sseConnections: sessionRevocations }),
      responseMeta: bffResponseMeta,
      // 프로덕션 응답에서는 내부 메시지를 숨기므로(trpc/error-formatter) 원인은 서버 로그에만 남긴다
      onError: ({ error, path }) => {
        if (error.code !== 'INTERNAL_SERVER_ERROR') return;
        log.error('trpc_internal_error', { path, message: error.message, stack: error.stack });
      },
    }),
  );

  // 동기화 신호 채널 — "네 데이터 바뀜"만 흘린다. 클라이언트는 신호를 받으면
  // 자기 커서로 task.changes를 당긴다 (신호 유실·중복은 커서가 흡수).
  app.get(
    SYNC_EVENTS_PATH,
    requireAuth({
      accessTokens: deps.accessTokens,
      refreshTokens: deps.refreshTokens,
      users: deps.users,
      cookieName: deps.config.accessCookieName,
      legacyCookieName: deps.config.legacyCookieFallback ? deps.config.legacyAccessCookieName : null,
    }),
    async (c) => {
      const userId = c.get('auth').userId;
      const rejectOverLimit = (scope: 'instance' | 'global') => {
        logSecurityEvent(log, 'rate_limited', {
          ip: getClientIp(c, deps.config),
          requestId: requestIdOf(c),
          userId,
          rule: 'sseConnections',
          path: SYNC_EVENTS_PATH,
          scope,
        });
        c.header('Retry-After', String(SSE_LIMIT_RETRY_AFTER_SECONDS));
        return errorResponse({
          c,
          status: 429,
          code: DOMAIN_ERROR_CODES.RATE_LIMITED,
          message: domainErrorMessage(DOMAIN_ERROR_CODES.RATE_LIMITED),
        });
      };
      // T051-A: 사용자당 동시 연결 상한(인스턴스 로컬). 강제 종료(closeAllForUser·종료)용 레지스트리도 겸한다.
      const lease = sseConnections.tryAcquire(userId);
      if (!lease) return rejectOverLimit('instance');
      // T060: 모든 Pod를 합친 상한. 슬롯 저장소(Redis) 장애면 로컬 상한만으로 허용한다(가용성 우선).
      const slots = deps.sseSlots;
      const slotId = crypto.randomUUID();
      let holdsSlot = false;
      if (slots) {
        try {
          holdsSlot = await slots.acquire(userId, slotId, deps.config.sseMaxConnectionsPerUser);
          if (!holdsSlot) {
            lease.release();
            return rejectOverLimit('global');
          }
        } catch (error) {
          log.warn('sse_slot_backend_error', { message: error instanceof Error ? error.message : String(error) });
        }
      }
      const releaseSlot = () => {
        if (!holdsSlot || !slots) return;
        holdsSlot = false;
        slots.release(userId, slotId).catch(() => {
          // 임대는 만료로 회수된다
        });
      };
      // T051 v1.2: 연결 최대 수명(기본 15분 = 액세스 토큰 수명) 뒤 서버가 닫는다 — 폐기된 세션의
      // 스트림이 계속 열려 있지 않게. 클라이언트는 재접속하며 인증을 다시 거친다(만료면 401 → refresh).
      const maxLifetimeMs = deps.config.sseMaxLifetimeMs;
      const lifetimeMs = maxLifetimeMs - Math.floor(Math.random() * maxLifetimeMs * SSE_LIFETIME_JITTER_RATIO);
      return streamSSE(c, async (stream) => {
        lease.onClose(() => stream.abort());
        let stopListening: (() => void) | null = null;
        // 구독 해제도 한 번만 — 두 번 부르면 같은 사용자의 새 구독 집합을 지울 수 있다.
        const unsubscribe = () => {
          stopListening?.();
          stopListening = null;
        };
        // abort(클라이언트 끊김)·에러·정상 종료(최대 수명) 어느 경로로 끝나도 카운트를 정확히 한 번 반환한다.
        stream.onAbort(() => {
          unsubscribe();
          lease.release();
          releaseSlot();
        });
        try {
          stopListening = deps.sync.subscribe(userId, () => {
            void stream.writeSSE({ event: SYNC_CHANGE_EVENT, data: '' });
          });
          const closeAt = Date.now() + lifetimeMs;
          // 접속(재접속) 직후 한 번 신호 — 끊겨 있던 사이 놓친 변경을 커서로 따라잡게 한다
          await stream.writeSSE({
            event: SYNC_CHANGE_EVENT,
            data: '',
            retry: SSE_RECONNECT_MIN_MS + Math.floor(Math.random() * SSE_RECONNECT_SPREAD_MS),
          });
          while (!stream.aborted) {
            const remaining = closeAt - Date.now();
            if (remaining <= 0) break;
            await stream.sleep(Math.min(SSE_PING_INTERVAL_MS, remaining));
            if (stream.aborted || Date.now() >= closeAt) break;
            await stream.writeSSE({ event: 'ping', data: '' }); // 프록시 idle timeout 방지
            if (holdsSlot && slots) slots.renew(userId, slotId).catch(() => {});
          }
        } catch (error) {
          // 내부 메시지를 스트림(클라이언트)으로 흘리지 않고 서버 로그에만 남긴다
          log.error('sse_stream_error', { message: error instanceof Error ? error.message : String(error) });
        } finally {
          unsubscribe();
          lease.release();
          releaseSlot();
        }
      });
    },
  );

  // T056: liveness — 프로세스가 응답하는지만 본다. 의존성 장애로 재시작시키지 않는다.
  app.get('/health', (c) => c.json({ status: 'ok' }));
  // T056: readiness — 종료 중이거나 DB에 닿지 못하면 503으로 트래픽에서 빠진다.
  return app.get('/ready', async (c) => {
    if (!deps.readiness) return c.json({ ready: true, draining: false, checks: {} });
    const report = await deps.readiness.check();
    c.header('Cache-Control', 'no-store');
    return c.json(report, report.ready ? 200 : 503);
  });
}

/**
 * T052-A: 라우터가 부르는 `ctx.sseConnections.closeAllForUser(userId)`를 "모든 인스턴스에서 끊기"로 넓힌다.
 * 이 인스턴스는 그 자리에서 동기로 끊고(응답 전에), 다른 인스턴스에는 `revoked` 메시지를 발행한다.
 * 모든 인스턴스는 받은 `revoked`로 자기 레지스트리의 연결을 끊는다. 라우터는 바꾸지 않는다.
 */
export function withRevocationBroadcast(
  local: SseConnectionRegistry,
  revocations: SessionRevocationBus | undefined,
): SseConnectionRegistry {
  if (!revocations) return local;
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
