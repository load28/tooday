import * as v from 'valibot';

export const userSchema = v.object({
  id: v.string(),
  email: v.string(),
  name: v.string(),
});

export const ACCOUNT_PARAM = 'account';
export const accountTag = (userId: string): string => userId.slice(-8);

export type User = v.InferOutput<typeof userSchema>;
