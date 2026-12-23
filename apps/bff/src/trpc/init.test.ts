import { expect, it } from 'bun:test';
import { authEntryProcedure, protectedProcedure, publicProcedure, sessionProcedure } from '#bff/trpc/init';

it('세션을 확인하지 않는 프로시저에서 userId를 읽으면 타입 오류다', () => {
  const procedures = [
    // @ts-expect-error
    publicProcedure.query(({ ctx }) => ctx.userId),
    // @ts-expect-error
    authEntryProcedure.query(({ ctx }) => ctx.userId),
    sessionProcedure.query(({ ctx }): string | null => ctx.userId),
    protectedProcedure.query(({ ctx }): string => ctx.userId),
  ];
  expect(procedures).toHaveLength(4);
});
