import type { TRPCDefaultErrorShape, TRPCError } from '@trpc/server';

export const INTERNAL_ERROR_PUBLIC_MESSAGE = '서버 오류가 발생했습니다.';

/** 호출 시점에 읽는다 — 테스트가 NODE_ENV를 바꿔 프로덕션 동작을 재현할 수 있게. */
export function isProductionEnv(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV === 'production';
}

/**
 * 프로덕션에서 예상치 못한 내부 에러(INTERNAL_SERVER_ERROR)의 메시지·스택을 숨긴다.
 * DomainError는 init.ts에서 이미 의도된 코드(401·404·409 등)로 매핑되므로 메시지가 그대로 남는다.
 * 원인은 서버 로그(app.ts의 tRPC onError)에만 남긴다.
 */
export function formatTrpcError({ shape, error }: { shape: TRPCDefaultErrorShape; error: TRPCError }): TRPCDefaultErrorShape {
  if (!isProductionEnv()) return shape;
  const { stack: _stack, ...data } = shape.data;
  if (error.code !== 'INTERNAL_SERVER_ERROR') return { ...shape, data };
  return { ...shape, message: INTERNAL_ERROR_PUBLIC_MESSAGE, data };
}
