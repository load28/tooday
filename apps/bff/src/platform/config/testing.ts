import type { BffConfig } from '#bff/platform/config';
import {
  DEFAULT_PASSWORD_HASH_LIMITS,
  DEFAULT_RATE_LIMITS,
  DEFAULT_READS_PER_USER,
  DEFAULT_SSE_MAX_CONNECTIONS,
  DEFAULT_SSE_MAX_CONNECTIONS_PER_USER,
  DEFAULT_SSE_MAX_LIFETIME_MS,
  DEFAULT_USER_QUOTAS,
} from '#bff/platform/config/limits';
import { NO_MIN_APP_VERSION } from '#bff/platform/config/native-app';
import {
  DEVELOPMENT_ACCESS_COOKIE,
  DEVELOPMENT_REFRESH_COOKIE,
  MAX_SESSION_CUTOFF_CACHE_TTL_MS,
} from '#bff/platform/config/session';

export function testConfig(overrides: Partial<BffConfig> = {}): BffConfig {
  return {
    port: 0,
    allowedOrigins: ['http://localhost:3000'],
    accessCookieName: DEVELOPMENT_ACCESS_COOKIE,
    refreshCookieName: DEVELOPMENT_REFRESH_COOKIE,
    cookieSecure: false,
    trustedProxyHops: 0,
    rateLimits: DEFAULT_RATE_LIMITS,
    sseMaxConnectionsPerUser: DEFAULT_SSE_MAX_CONNECTIONS_PER_USER,
    sseMaxConnections: DEFAULT_SSE_MAX_CONNECTIONS,
    sseMaxLifetimeMs: DEFAULT_SSE_MAX_LIFETIME_MS,
    jwtSecret: 'test-only-not-a-secret-jwt',
    jwtSecretPrevious: null,
    emailHashSecret: 'test-only-not-a-secret-email-hash',
    accessTtlMs: 60_000,
    refreshIdleTtlMs: 60_000,
    refreshAbsoluteTtlMs: 120_000,
    refreshReuseGraceMs: 0,
    databaseUrl: '',
    pgPoolSize: 1,
    redisUrl: null,
    logRequests: false,
    isProduction: false,
    bodyLimitBytes: 100 * 1024,
    pgTimeouts: {
      statementTimeoutMs: 10_000,
      idleInTransactionTimeoutMs: 10_000,
      connectTimeoutMs: 5_000,
      queryResponseTimeoutMs: 30_000,
    },
    readsPerUser: DEFAULT_READS_PER_USER,
    quotas: DEFAULT_USER_QUOTAS,
    passwordHash: DEFAULT_PASSWORD_HASH_LIMITS,
    sessionCutoffCacheTtlMs: MAX_SESSION_CUTOFF_CACHE_TTL_MS,
    minSupportedAppVersion: { ios: NO_MIN_APP_VERSION, android: NO_MIN_APP_VERSION },
    webTicketsEnabled: false,
    sessionStoreRetry: { everyMs: 0, withinMs: 0 },
    ...overrides,
  };
}
