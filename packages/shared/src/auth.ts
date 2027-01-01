import * as v from 'valibot';
import { storableTextSchema } from './text';
import { userSchema } from './user';

export const MIN_PASSWORD_LENGTH = 8;
/** 비밀번호 상한 — 가입·비밀번호 변경에만 적용. argon2 해시 CPU DoS 방지(T051). */
export const MAX_PASSWORD_LENGTH = 128;
/** 로그인 입력 상한(T051 v1.4). 가입 상한(128)보다 커서, 이미 긴 비밀번호로 가입한 사용자가 잠기지 않는다. */
export const MAX_LOGIN_PASSWORD_LENGTH = 1024;
/** 이메일 상한 — RFC 5321 경로 길이(T051). */
export const MAX_EMAIL_LENGTH = 254;
/** 이름 상한(T051). */
export const MAX_NAME_LENGTH = 50;
/** refresh/logout 요청 body의 refreshToken 상한(T051 v1.5). */
const MAX_REFRESH_TOKEN_LENGTH = 256;

export const newPasswordSchema = v.pipe(v.string(), v.minLength(MIN_PASSWORD_LENGTH), v.maxLength(MAX_PASSWORD_LENGTH));
export const existingPasswordSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(MAX_LOGIN_PASSWORD_LENGTH));

// 스키마는 검증 규칙(계약)만 정의한다. 사용자향 문구는 각 화면이 발생 가능한
// issue 타입(v.InferIssue)으로 매핑해 소유한다 — docs/research/2026-07-04-validation-message-separation.md
export const signupRequestSchema = v.object({
  email: v.pipe(storableTextSchema, v.trim(), v.email(), v.maxLength(MAX_EMAIL_LENGTH)),
  password: newPasswordSchema,
  name: v.pipe(storableTextSchema, v.trim(), v.minLength(1), v.maxLength(MAX_NAME_LENGTH)),
  signupKey: v.optional(v.pipe(v.string(), v.uuid(), v.toLowerCase())),
});

export const loginRequestSchema = v.object({
  email: v.pipe(storableTextSchema, v.trim(), v.minLength(1), v.maxLength(MAX_EMAIL_LENGTH)),
  password: existingPasswordSchema,
});

/**
 * 토큰 쌍. 웹은 이 값을 무시하고 httpOnly 쿠키(Set-Cookie)로 인증하지만,
 * 네이티브/웹뷰 브릿지는 쿠키를 못 쓰므로 body로 받아 Authorization 헤더에 싣는다.
 * - accessToken: 무상태 JWT(짧음). 매 요청 서명 검증만으로 인증.
 * - refreshToken: 불투명 문자열(김). 액세스 만료 시 재발급받는 용도.
 */
export const tokenPairSchema = v.object({
  accessToken: v.string(),
  refreshToken: v.string(),
});

/**
 * 네이티브 클라이언트 표시 헤더(T051 v1.2). 이 헤더가 있는 요청에만 login/signup/refresh가
 * 본문에 토큰을 싣는다. 웹(브라우저)은 쿠키만 받는다 — 토큰이 JS에 닿지 않게.
 * BFF CORS allowHeaders에 이 헤더를 넣지 않는다: 브라우저 JS(XSS 포함)는 교차 출처로 이 헤더를
 * 붙일 수 없고, CORS를 타지 않는 네이티브 HTTP 클라이언트만 붙일 수 있다.
 */
export const CLIENT_KIND_HEADER = 'X-Client';
export const NATIVE_CLIENT_KIND = 'native';

/** 네이티브(`X-Client: native`)에만 토큰이 실린다. 웹 응답은 user만. */
export const authResponseSchema = v.object({
  user: userSchema,
  accessToken: v.optional(v.string()),
  refreshToken: v.optional(v.string()),
});

export const refreshKeySchema = v.pipe(v.string(), v.regex(/^[A-Za-z0-9._~-]{43,128}$/));

/**
 * 리프레시 회전 요청. 웹은 리프레시 쿠키로 인증하고, 네이티브/웹뷰
 * 브릿지는 쿠키를 못 쓰므로 refreshToken을 body로 넘긴다 — 둘 다 지원하도록 optional.
 */
export const refreshRequestSchema = v.object({
  refreshToken: v.optional(v.pipe(v.string(), v.maxLength(MAX_REFRESH_TOKEN_LENGTH))),
  refreshKey: v.optional(refreshKeySchema),
});

/**
 * 로그아웃 요청(T051 v1.4). 웹은 리프레시 쿠키로 폐기하고, 네이티브(Bearer)는 body의
 * refreshToken으로 서버 세션을 폐기한다. 입력 자체는 생략 가능해서, 배포 직후 캐시된 옛 화면이
 * body 없이(`undefined`) 호출해도 400이 나지 않는다. `{}`도 같다.
 */
export const logoutRequestSchema = v.optional(
  v.object({
    refreshToken: v.optional(v.pipe(v.string(), v.maxLength(MAX_REFRESH_TOKEN_LENGTH))),
  }),
);

/** 리프레시 회전 결과 — 웹은 성공 여부만(새 토큰은 쿠키), 네이티브는 새 토큰 쌍도 본문으로 받는다. */
export const refreshResponseSchema = v.object({
  ok: v.literal(true),
  accessToken: v.optional(v.string()),
  refreshToken: v.optional(v.string()),
});

/** 앱 세션이 WebView에 웹 세션을 만들 때 쓰는 한 번 쓰는 표(T429). 64자 hex, 60초. */
export const webTicketSchema = v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/));
export const issueWebTicketResponseSchema = v.object({ ticket: webTicketSchema });
export type IssueWebTicketResponse = v.InferOutput<typeof issueWebTicketResponseSchema>;

export type SignupRequest = v.InferOutput<typeof signupRequestSchema>;
export type LoginRequest = v.InferOutput<typeof loginRequestSchema>;
export type TokenPair = v.InferOutput<typeof tokenPairSchema>;
export type AuthResponse = v.InferOutput<typeof authResponseSchema>;
export type RefreshResponse = v.InferOutput<typeof refreshResponseSchema>;

/** 현재 인증 사용자 조회 — 익명은 200 + null, 무효 자격증명은 BFF에서 401. */
export const currentUserResponseSchema = v.object({
  user: v.nullable(userSchema),
});

export type CurrentUserResponse = v.InferOutput<typeof currentUserResponseSchema>;
