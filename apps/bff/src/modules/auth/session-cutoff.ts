/** replacePassword(비밀번호 변경)와 endUserSessions(모든 기기 로그아웃·계정 삭제·운영자 도구)가 sessions_valid_after에 쓰는 값 — now를 초 단위로 절삭한다 (T051 D v1.7) */
export function currentSessionCutoffSeconds(nowMs = Date.now()): number {
  return Math.floor(nowMs / 1000);
}

/**
 * 발급 시각이 cutoff보다 이르면 무효. iat(초)가 없으면(배포 전 토큰) cutoff가 있을 때 거부한다.
 * 같은 초(iat === cutoff)는 유효 — 절삭 직후 발급한 새 토큰 쌍이 살아남게.
 */
export function isIssuedBeforeCutoff(issuedSeconds: number | null | undefined, cutoffSeconds: number | null): boolean {
  if (cutoffSeconds === null) return false;
  return (issuedSeconds ?? 0) < cutoffSeconds;
}
