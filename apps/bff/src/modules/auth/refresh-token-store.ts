import type { RedisClient } from 'bun';
import type { Kysely } from 'kysely';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { RedisWebTicketStore } from '#bff/modules/auth/adapters/redis-web-tickets';
import { SqlRefreshTokenStore, SqlWebTicketStore } from '#bff/modules/auth/adapters/sql';
import type { ExpiredTokenCleaner, RefreshTokenStore, WebTicketStore } from '#bff/modules/auth/ports';
import type { SessionConfig } from '#bff/platform/config/session';
import type { DatabaseSchema } from '#bff/platform/db/schema';

export type RefreshTokenBackend = 'redis' | 'sql';

export interface RefreshTokenStoreBundle {
  store: RefreshTokenStore;
  backend: RefreshTokenBackend;
  /**
   * 주기 청소가 쓸, 받은 연결 위의 저장소를 만든다. 청소가 필요 없으면 null.
   * Redis는 네이티브 TTL이 자동 evict하므로 null, DB 테이블은 조회에 안 걸리는
   * 만료 행이 쌓이므로 함수. 컴포지션 루트가 `!redisUrl` 부정 조건 대신 이 의도를 읽는다.
   */
  expiredTokenCleanerOn: ((conn: Kysely<DatabaseSchema>) => ExpiredTokenCleaner) | null;
}

export interface CreateRefreshTokenStoreDeps {
  /** 있으면 Redis, null이면 DB 테이블 */
  redis: RedisClient | null;
  db: Kysely<DatabaseSchema>;
}

/**
 * 리프레시 토큰 저장소 백엔드를 고른다. 선택 조건을 컴포지션 루트에서 걷어내
 * 포트 어댑터 옆 한 곳에 모으고, 백엔드별 만료 청소 필요 여부까지 함께 확정해 돌려준다.
 */
export function createRefreshTokenStore(
  config: Pick<SessionConfig, 'refreshIdleTtlMs' | 'refreshAbsoluteTtlMs' | 'refreshReuseGraceMs'>,
  { redis, db }: CreateRefreshTokenStoreDeps,
): RefreshTokenStoreBundle {
  const lifetimes = {
    idleTtlMs: config.refreshIdleTtlMs,
    absoluteTtlMs: config.refreshAbsoluteTtlMs,
    reuseGraceMs: config.refreshReuseGraceMs,
  };
  if (redis) {
    return {
      store: new RedisRefreshTokenStore({ redis, ...lifetimes }),
      backend: 'redis',
      expiredTokenCleanerOn: null,
    };
  }
  const storeOn = (conn: Kysely<DatabaseSchema>) => new SqlRefreshTokenStore({ db: conn, ...lifetimes });
  return { store: storeOn(db), backend: 'sql', expiredTokenCleanerOn: storeOn };
}

export function createWebTicketStore({ redis, db }: CreateRefreshTokenStoreDeps): WebTicketStore {
  return redis ? new RedisWebTicketStore(redis) : new SqlWebTicketStore(db);
}
