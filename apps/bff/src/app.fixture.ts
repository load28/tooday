import { expect } from 'bun:test';
import { authResponseSchema, CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, projectSchema, TRPC_ENDPOINT } from '@tooday/shared';
import * as v from 'valibot';
import type { AppDeps } from '#bff/app';
import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { SqlProjectStore, SqlTaskStore, SqlTaskSyncReader } from '#bff/modules/task/adapters/sql';
import { SqlUserReader } from '#bff/modules/user/adapters/sql';
import type { BffConfig } from '#bff/platform/config';
import { testConfig } from '#bff/platform/config/testing';
import { testDatabase } from '#bff/platform/db/testing';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';
import { silentLogger } from '#bff/platform/testing';
import { memoryStores, testApp } from '#bff/testing';

export function setup(
  overrides: Partial<BffConfig> = {},
  deps: Partial<Pick<AppDeps, 'logger' | 'refreshTokens' | 'readiness'>> = {},
) {
  const config = testConfig(overrides);
  const stores = memoryStores(config);
  const sync = new InMemorySyncBroker({ logger: silentLogger });
  const app = testApp({ config, ...stores, sync, ...deps });
  return { app, config, sync, users: stores.users };
}

export type TestApp = ReturnType<typeof setup>['app'];

export async function setupSql(overrides: Partial<BffConfig> = {}, deps: Partial<Pick<AppDeps, 'logger'>> = {}) {
  const config = testConfig(overrides);
  const db = await testDatabase();
  const refreshTokens = new SqlRefreshTokenStore({
    db,
    idleTtlMs: config.refreshIdleTtlMs,
    absoluteTtlMs: config.refreshAbsoluteTtlMs,
    reuseGraceMs: config.refreshReuseGraceMs,
  });
  const app = testApp({
    config,
    users: new SqlUserStore(db),
    userReader: new SqlUserReader(db),
    refreshTokens,
    tasks: new SqlTaskStore(db, config.quotas.tasksPerUser),
    projects: new SqlProjectStore(db, config.quotas.projectsPerUser),
    taskSync: new SqlTaskSyncReader(db),
    ...deps,
  });
  return { app, config, db, refreshTokens };
}

export const SIGNUP_BODY = { email: 'test@tooday.app', password: 'tooday-pass-123', name: '테스터' };

export function trpcPath(procedure: string): string {
  return `${TRPC_ENDPOINT}/${procedure}`;
}

// T051-A(v1.2): 토큰은 `X-Client: native` 요청에만 본문으로 온다. 토큰을 받아 Bearer로 쓰는 테스트는
// 이 헤더를 싣는다(네이티브 경로). 웹(쿠키만) 경로는 auth-abuse.test.ts가 검증한다.
export const NATIVE_CLIENT_HEADERS = { [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND };

/** 네이티브 응답 — 토큰이 반드시 실린다 */
export const nativeAuthResponseSchema = v.object({
  ...authResponseSchema.entries,
  accessToken: v.string(),
  refreshToken: v.string(),
});

export const createProjectResponseSchema = v.object({ project: projectSchema, syncSeq: v.number() });

export function postJson({ input, headers = {} }: { input?: unknown; headers?: Record<string, string> } = {}): RequestInit {
  return {
    method: 'POST',
    // 브라우저는 POST에 Origin을 싣는다 — 쿠키 요청의 CSRF Origin 검사를 통과하는 기본값
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000', ...headers },
    body: input === undefined ? undefined : JSON.stringify(input),
  };
}

export function refreshCookieHeader({ config, token }: { config: BffConfig; token: string }): string {
  return `${config.refreshCookieName}=${token}`;
}

const trpcSuccessEnvelopeSchema = v.object({ result: v.object({ data: v.unknown() }) });

export async function unwrapTrpcData<TSchema extends v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>>({
  res,
  schema,
}: {
  res: Response;
  schema: TSchema;
}): Promise<v.InferOutput<TSchema>> {
  const envelope = v.parse(trpcSuccessEnvelopeSchema, await res.json());
  const data = v.parse(schema, envelope.result.data);
  expect(data).toStrictEqual(envelope.result.data);
  return data;
}

export async function signup(app: TestApp) {
  const res = await app.request(trpcPath('auth.signup'), postJson({ input: SIGNUP_BODY, headers: NATIVE_CLIENT_HEADERS }));
  const { user, accessToken, refreshToken } = await unwrapTrpcData({ res, schema: nativeAuthResponseSchema });
  // token = 액세스 JWT(Bearer 인증용). refreshToken = 회전용 불투명 토큰.
  return { res, user, token: accessToken, refreshToken, setCookies: res.headers.getSetCookie() };
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
