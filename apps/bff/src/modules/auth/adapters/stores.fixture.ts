import { InMemoryRefreshTokenStore, InMemoryUserStore } from '#bff/modules/auth/adapters/memory';
import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import type { PasswordHasher } from '#bff/modules/auth/password';
import type { RefreshTokenStore, UserStore } from '#bff/modules/auth/ports';
import type { AuditEvent } from '#bff/platform/db/audit';
import { storedAuditEvents, testDatabase } from '#bff/platform/db/testing';

interface Stores {
  users: UserStore;
  refreshTokens: RefreshTokenStore;
  auditEvents: () => Promise<AuditEvent[]>;
}

interface Implementation {
  name: string;
  make: (options: {
    idleTtlMs: number;
    absoluteTtlMs: number;
    reuseGraceMs?: number;
    hasher?: PasswordHasher;
  }) => Promise<Stores>;
}

export const IMPLEMENTATIONS: Implementation[] = [
  {
    name: 'memory',
    make: async ({ idleTtlMs, absoluteTtlMs, reuseGraceMs = 0, hasher }) => {
      const users = new InMemoryUserStore(hasher);
      return {
        users,
        refreshTokens: new InMemoryRefreshTokenStore({ idleTtlMs, absoluteTtlMs, reuseGraceMs }),
        auditEvents: async () => users.auditEvents,
      };
    },
  },
  {
    name: 'sql(postgres)',
    make: async ({ idleTtlMs, absoluteTtlMs, reuseGraceMs = 0, hasher }) => {
      const db = await testDatabase();
      return {
        users: new SqlUserStore(db, hasher),
        refreshTokens: new SqlRefreshTokenStore({ db, idleTtlMs, absoluteTtlMs, reuseGraceMs }),
        auditEvents: storedAuditEvents,
      };
    },
  },
];

export const INPUT = { email: 'store@tooday.app', password: 'password123', name: '스토어', requestId: 'req-signup' };
export const LONG = { idleTtlMs: 60_000, absoluteTtlMs: 120_000, reuseGraceMs: 0 };
