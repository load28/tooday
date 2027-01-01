import type { User } from '@tooday/shared';
import type { SessionCutoffEvent } from '#bff/platform/security-events';

export interface CreateUserInput {
  email: string;
  password: string;
  name: string;
  signupKey?: string;
  requestId: string | null;
}

export type VerifySignupInput = Pick<CreateUserInput, 'email' | 'password' | 'signupKey'>;

/** getSessionCutoff의 결과 — 캐시가 그대로 담는 값 */
export interface SessionCutoff {
  exists: boolean;
  validAfterSeconds: number | null;
}

export interface VerifiedPassword {
  userId: string;
  version: string;
}

export interface VerifiedCredentials {
  user: User;
  verified: VerifiedPassword;
}

export interface ReplacePasswordInput {
  verified: VerifiedPassword;
  newPassword: string;
  requestId: string | null;
}

export interface DeleteAccountInput {
  verified: VerifiedPassword;
  requestId: string | null;
}

export interface SetSessionsValidAfterInput {
  userId: string;
  validAfterSeconds: number;
  event: SessionCutoffEvent;
  requestId: string | null;
}

export interface ReplacedPassword {
  verified: VerifiedPassword;
  validAfterSeconds: number;
}

/**
 * 계정 생성·자격 증명 검증 — users 테이블의 단일 작성자(소유 모듈).
 * 프로필 조회는 user 모듈이 자기 포트(UserReader)로 소유한다.
 */
export interface UserStore {
  create(input: CreateUserInput): Promise<User>;
  verifySignup(input: VerifySignupInput): Promise<VerifiedCredentials | null>;
  verifyCredentials(input: { email: string; password: string }): Promise<VerifiedCredentials | null>;
  // --- 계정 보호 (T051 D) ---
  /** 로그인한 사용자의 비밀번호 재확인 — 사용자가 없거나 틀리면 null */
  verifyPasswordById(input: { userId: string; password: string }): Promise<VerifiedPassword | null>;
  isPasswordCurrent(verified: VerifiedPassword): Promise<boolean>;
  /**
   * 확인한 비밀번호가 아직 저장된 비밀번호일 때만 새 비밀번호 해시와 세션 전역 무효화 시각을 함께 바꾸고(한쪽만 바뀌지 않는다) 가입 키를 비운 뒤,
   * 새 비밀번호의 확인 결과와 저장한 시각을 돌려준다. 그새 바뀌었거나 사용자가 없으면 null
   */
  replacePassword(input: ReplacePasswordInput): Promise<ReplacedPassword | null>;
  /**
   * 확인한 비밀번호가 아직 저장된 비밀번호일 때만 users 행을 삭제한다 — 태스크·프로젝트·sync 카운터·리프레시 행은 FK cascade.
   * 그새 바뀌었거나 사용자가 없으면 false
   */
  deleteAccount(input: DeleteAccountInput): Promise<boolean>;
  /**
   * 세션 전역 무효화 시각(unix 초). 사용자가 없으면 exists: false.
   * changePassword·logoutAll이 찍은 값보다 이른 세션·액세스는 거부한다 (T051 D v1.7).
   */
  getSessionCutoff(userId: string): Promise<SessionCutoff>;
  /** 초 단위로 절삭한 시각을 저장한다 — 이후 발급분은 이 시각 이상이라 유효하다 */
  setSessionsValidAfter(input: SetSessionsValidAfterInput): Promise<void>;
}

export interface RefreshToken {
  /** 원문 — 클라이언트만 가진다. 저장소에는 해시로만 남긴다(불투명 문자열). */
  token: string;
  userId: string;
  /** 회전 세션 식별자(sid) — 토큰의 앞부분(세션 비밀)에서 나온다(T329). 회전해도 유지된다. 재사용 탐지 단위. */
  sessionId: string;
  parentSessionId: string | null;
  /** idle 만료(슬라이딩) — 회전할 때마다 now+idle로 다시 연장된다. */
  expiresAt: number;
  /** 절대 만료(하드캡) — 로그인 시 박히고 회전해도 안 늘어난다. */
  absoluteExpiresAt: number;
  /** 세션(패밀리) 최초 발급 시각(ms). 회전해도 유지. sessions_valid_after 비교에 쓴다 */
  sessionCreatedAt: number;
}

export interface RotateOptions {
  refreshKey?: string;
  /** 회전 중 관찰 지점 — 저장소는 요청 문맥(IP·요청 ID)을 모르므로 호출자가 로그를 남기게 알린다. */
  onReuseDetected?: (session: { userId: string; sessionId: string }) => void;
}

export interface RefreshTokenStore {
  /** 로그인/회원가입 — 새 세션의 리프레시 토큰. absolute 캡을 지금부터 건다. */
  issue(userId: string): Promise<RefreshToken>;
  issueChild(parentSessionId: string): Promise<RefreshToken | null>;
  /**
   * 회전 — 유효하면 옛 토큰을 supersede하고 같은 세션의 새 토큰을 발급한다
   * (idle 슬라이딩, absolute 유지). 없거나 idle/absolute 만료면 null.
   *
   * 같은 갱신 키로 다시 온 옛 토큰에는, 그때 만든 새 토큰이 아직 쓰이지 않았으면 그 토큰을 그대로 돌려준다.
   *
   * 재사용 탐지: 그 밖에 이미 supersede된(=한 번 회전된) 토큰이 다시 제시되면, 유예 안이면 세션을 두고 REFRESH_SUPERSEDED를 던진다.
   * 유예를 지났거나 저장소에 기록이 남지 않은 토큰이면 탈취 신호로 보고 세션 전체를 무효화한 뒤 null을 돌려준다.
   * 이때 options.onReuseDetected로 알린다(보안 이벤트 로그, T051). 끝난 세션의 토큰은 거절만 한다.
   * 앱 세션이 끝난 웹 세션의 토큰이면 웹 세션을 끝내고 null을 돌려준다. onReuseDetected는 부르지 않는다.
   */
  rotate(token: string, options?: RotateOptions): Promise<RefreshToken | null>;
  findRenewableUserId(token: string, refreshKey?: string): Promise<string | null>;
  /** 로그아웃 — 해당 토큰이 속한 세션과 이어진 세션을 함께 폐기. 앱 세션과 웹 세션 어느 쪽 토큰이든 둘 다 끝난다 */
  revoke(token: string): Promise<void>;
  /** 전 기기 로그아웃·비밀번호 변경·계정 삭제(T051 D) — 이 사용자의 모든 세션(리프레시 토큰)을 폐기 */
  revokeAllForUser(userId: string): Promise<void>;
  /**
   * 사고 대응(침해 대응 런북 2.2) — 모든 사용자의 모든 세션을 폐기한다. 명령이 시작되기 전부터 있던 세션은
   * 모두 끝나고, 도는 동안 새로 로그인한 세션은 남을 수 있다.
   */
  revokeAll(): Promise<void>;
  /**
   * 세션 라이브니스 체크 — 사용자를 확인하는 요청마다 액세스 JWT 검증 뒤 `sid`로 호출한다.
   * 세션은 자기 리프레시 토큰으로 존재한다: 아직 회전되지 않은 마지막 토큰이 살아있으면 true, 폐기(로그아웃/재사용 탐지)
   * 됐거나 그 토큰이 만료(idle/absolute)됐으면 false. 무상태 액세스에 즉시 무효화를 부여하는 유일한 지점.
   */
  isSessionLive(sessionId: string): Promise<boolean>;
  /** 만료(idle/absolute) 토큰 청소 배치 — 최대 limit개를 지우고 지운 행 수를 반환한다 */
  deleteExpired(limit: number): Promise<number>;
}

export interface WebTicketStore {
  issue(parentSessionId: string): Promise<string>;
  redeem(ticket: string): Promise<string | null>;
}

export type ExpiredTokenCleaner = Pick<RefreshTokenStore, 'deleteExpired'>;
