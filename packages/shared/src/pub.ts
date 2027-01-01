import * as v from 'valibot';

const appVersionSchema = v.pipe(v.string(), v.regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/));

/** 앱 부트스트랩 시 클라이언트가 읽는 공개 설정 — 유저별로 달라지지 않는다(공유 캐시 대상). */
export const appConfigResponseSchema = v.object({
  version: v.string(),
  minSupportedAppVersion: v.object({
    ios: appVersionSchema,
    android: appVersionSchema,
  }),
  features: v.object({
    projects: v.boolean(),
    timeline: v.boolean(),
  }),
});

export type AppConfigResponse = v.InferOutput<typeof appConfigResponseSchema>;
