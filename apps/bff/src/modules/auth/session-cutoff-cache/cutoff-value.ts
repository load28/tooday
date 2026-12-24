import type { SessionCutoff } from '#bff/modules/auth/ports';

/** 'x' = 사용자 없음(삭제 표시), 'n' = cutoff 없음, 숫자 = unix 초 */
export function encodeSessionCutoff({ exists, validAfterSeconds }: SessionCutoff): string {
  if (!exists) return 'x';
  return validAfterSeconds === null ? 'n' : String(validAfterSeconds);
}

export function decodeSessionCutoff(raw: string | null | undefined): SessionCutoff | undefined {
  if (raw === null || raw === undefined) return undefined;
  if (raw === 'x') return { exists: false, validAfterSeconds: null };
  if (raw === 'n') return { exists: true, validAfterSeconds: null };
  // 정수만 인정 — 알 수 없는 값은 미스로 보고 DB에서 다시 읽는다(fail-closed는 DB 경로가 지킨다)
  if (!/^\d{1,15}$/.test(raw)) return undefined;
  return { exists: true, validAfterSeconds: Number(raw) };
}

/** set의 단조 규칙 — 새 값이 현재 값을 대체해도 되는가. 삭제 표시는 최종, 더 이른 cutoff로는 후퇴하지 않는다. */
export function shouldReplaceCutoff(current: SessionCutoff | undefined, next: SessionCutoff): boolean {
  if (!current) return true;
  if (!current.exists) return false;
  if (!next.exists) return true;
  if (next.validAfterSeconds === null) return current.validAfterSeconds === null;
  return current.validAfterSeconds === null || next.validAfterSeconds >= current.validAfterSeconds;
}

export function assertWritableCutoff(value: SessionCutoff): void {
  if (value.exists && value.validAfterSeconds === null) {
    throw new Error('session cutoff write requires a cutoff or a deletion');
  }
}
