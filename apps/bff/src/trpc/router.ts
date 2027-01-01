import type { AccessTokenService } from '#bff/modules/auth/access-token';
import type { RefreshTokenStore, UserStore, WebTicketStore } from '#bff/modules/auth/ports';
import { createAuthRouter } from '#bff/modules/auth/router';
import { createPubRouter, type PubRouterDeps } from '#bff/modules/pub/router';
import type { ProjectStore, TaskStore, TaskSyncReader } from '#bff/modules/task/ports';
import { createTaskRouter } from '#bff/modules/task/router';
import type { UserReader } from '#bff/modules/user/ports';
import type { RetryWindow } from '#bff/platform/retry-idempotent';
import type { SyncBroker } from '#bff/platform/sync-broker';
import { router } from '#bff/trpc/init';

export interface AppRouterDeps extends PubRouterDeps {
  users: UserStore;
  userReader: UserReader;
  refreshTokens: RefreshTokenStore;
  webTickets: WebTicketStore;
  webTicketsEnabled: boolean;
  accessTokens: AccessTokenService;
  tasks: TaskStore;
  projects: ProjectStore;
  sync: SyncBroker;
  taskSync: TaskSyncReader;
  /** T051-A: 이메일 식별자 HMAC */
  hashEmail(email: string): string;
  retryWindow: RetryWindow;
}

export function createAppRouter(deps: AppRouterDeps) {
  return router({
    pub: createPubRouter(deps),
    auth: createAuthRouter({ ...deps, findUserById: (userId) => deps.userReader.findById(userId) }),
    task: createTaskRouter(deps),
  });
}

export type AppRouter = ReturnType<typeof createAppRouter>;
