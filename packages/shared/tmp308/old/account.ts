import * as v from 'valibot';
import { existingPasswordSchema, newPasswordSchema, tokenPairSchema } from './auth';

export const changePasswordRequestSchema = v.object({
  currentPassword: existingPasswordSchema,
  newPassword: newPasswordSchema,
});

/** 비밀번호 변경 결과 — 다른 기기 세션은 모두 폐기되고 이 기기는 새 토큰 쌍을 받는다(웹은 쿠키, 네이티브는 본문) */
export const changePasswordResponseSchema = v.object({
  ok: v.literal(true),
  tokens: v.optional(tokenPairSchema),
});

export const deleteAccountRequestSchema = v.object({
  password: existingPasswordSchema,
});

export const okResponseSchema = v.object({ ok: v.literal(true) });

export type ChangePasswordRequest = v.InferOutput<typeof changePasswordRequestSchema>;
export type ChangePasswordResponse = v.InferOutput<typeof changePasswordResponseSchema>;
export type DeleteAccountRequest = v.InferOutput<typeof deleteAccountRequestSchema>;
export type OkResponse = v.InferOutput<typeof okResponseSchema>;
