import type { AppConfigResponse } from '@tooday/shared';
import { publicProcedure, router } from '#bff/trpc/init';

export interface PubRouterDeps {
  minSupportedAppVersion: AppConfigResponse['minSupportedAppVersion'];
}

/** 공유 캐시 대상 — 유저별로 달라지는 데이터 금지 (ctx.user 참조 금지) */
export function createPubRouter({ minSupportedAppVersion }: PubRouterDeps) {
  return router({
    appConfig: publicProcedure.query(
      (): AppConfigResponse => ({
        version: '0.0.0',
        minSupportedAppVersion,
        features: {
          projects: true,
          timeline: true,
        },
      }),
    ),
  });
}
