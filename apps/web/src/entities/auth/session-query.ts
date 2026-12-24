import { userSchema } from '@tooday/shared';
import * as v from 'valibot';

export const sessionRowSchema = v.object({ id: v.literal('current'), user: v.nullable(userSchema) });
export type SessionRow = v.InferOutput<typeof sessionRowSchema>;

export interface SessionQuery {
  queryKey: readonly ['auth-session'];
  staleTime: number;
  gcTime: number;
  queryFn(context: { signal: AbortSignal }): Promise<SessionRow[]>;
}
