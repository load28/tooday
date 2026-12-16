import type { TRPCDefaultErrorShape, TRPCError } from '@trpc/server';
import { type DomainErrorCode, findDomainError } from '#bff/platform/errors';
import { isProductionLike } from '#bff/platform/node-env';

export const INTERNAL_ERROR_PUBLIC_MESSAGE = '서버 오류가 발생했습니다.';

/** 호출 시점에 읽는다 — 테스트가 process.env를 바꿔 프로덕션 동작을 재현할 수 있게. 규칙은 platform/node-env.ts. */
export function isProductionEnv(env: Record<string, string | undefined> = process.env): boolean {
  return isProductionLike(env);
}

type AppErrorShape = TRPCDefaultErrorShape & { data: { appCode?: DomainErrorCode } };

/**
 * 프로덕션에서 예상치 못한 내부 에러(INTERNAL_SERVER_ERROR)의 메시지·스택을 숨긴다.
 * DomainError는 init.ts에서 이미 의도된 코드(401·404·409 등)로 매핑되므로 메시지가 그대로 남고,
 * 도메인 코드는 `data.appCode`에 실린다(T052 v1.2). 프로덕션 500에는 appCode를 싣지 않는다.
 * 원인은 서버 로그(app.ts의 tRPC onError)에만 남긴다.
 */
export function formatTrpcError({ shape, error }: { shape: TRPCDefaultErrorShape; error: TRPCError }): AppErrorShape {
  const domain = findDomainError(error);
  const data: AppErrorShape['data'] = domain ? { ...shape.data, appCode: domain.code } : { ...shape.data };
  const next = { ...shape, data };
  if (!isProductionEnv()) return next;
  const { stack: _stack, ...safeData } = next.data;
  if (error.code !== 'INTERNAL_SERVER_ERROR') return { ...next, data: safeData };
  const { appCode: _appCode, ...publicData } = safeData;
  return { ...next, message: INTERNAL_ERROR_PUBLIC_MESSAGE, data: publicData };
}
