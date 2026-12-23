import * as v from 'valibot';
import { MIN_PASSWORD_LENGTH, tokenPairSchema } from './auth';

/**
 * 계정 보호(T051 D) 계약. auth.ts는 A 단위 소유라 계정 관리 계약은 이 파일에 둔다.
 * 새 비밀번호 상한은 A의 정책(8–128자)과 같다 — A 통합 후 auth.ts의 상수로 합친다.
 * 재확인용 현재 비밀번호는 login과 같이 1024자까지 받는다(스펙 v1.4 — 기존 장문 비밀번호 사용자 보호).
 */
export const ACCOUNT_PASSWORD_MAX_LENGTH = 128;
export const CURRENT_PASSWORD_MAX_LENGTH = 1024;

const newPasswordSchema = v.pipe(v.string(), v.minLength(MIN_PASSWORD_LENGTH), v.maxLength(ACCOUNT_PASSWORD_MAX_LENGTH));
/** 재확인용 현재 비밀번호 — 정책 하한은 걸지 않되(예전 정책 계정 보호) login과 같은 상한은 건다(긴 입력의 해시 비용 DoS 방지) */
const currentPasswordSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(CURRENT_PASSWORD_MAX_LENGTH));

export const changePasswordRequestSchema = v.object({
  currentPassword: currentPasswordSchema,
  newPassword: newPasswordSchema,
});

/** 비밀번호 변경 결과 — 다른 기기 세션은 모두 폐기되고 이 기기는 새 토큰 쌍을 받는다(웹은 쿠키, 네이티브는 본문) */
export const changePasswordResponseSchema = v.object({
  ok: v.literal(true),
  tokens: v.optional(tokenPairSchema),
});

export const deleteAccountRequestSchema = v.object({
  password: currentPasswordSchema,
});

export const okResponseSchema = v.object({ ok: v.literal(true) });

export type ChangePasswordRequest = v.InferOutput<typeof changePasswordRequestSchema>;
export type ChangePasswordResponse = v.InferOutput<typeof changePasswordResponseSchema>;
export type DeleteAccountRequest = v.InferOutput<typeof deleteAccountRequestSchema>;
export type OkResponse = v.InferOutput<typeof okResponseSchema>;
