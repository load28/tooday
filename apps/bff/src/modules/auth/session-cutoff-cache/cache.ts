import type { SessionCutoff } from '#bff/modules/auth/ports';

/**
 * sessions_valid_after 캐시 (T052 C, v1.1). 인증 요청마다 하던 users 조회를 줄인다.
 * - fill: 미스 뒤 DB에서 읽은 값. 이미 값이 있으면 덮지 않는다(Redis: SET NX PX, LRU: 존재하면 no-op).
 *   다른 인스턴스가 먼저 새 cutoff를 써 넣은 뒤, 옛 DB 값을 읽은 쓰기가 늦게 도착해도 되돌리지 못한다.
 * - set: 비밀번호 변경·logoutAll·계정 삭제 직후 덮어쓴다(삭제가 아니라 SET). 더 이른 cutoff로
 *   되돌리지 않고, 삭제 표시('x')는 끝까지 유지한다(재시도·동시 쓰기의 순서가 뒤바뀌어도 안전).
 */
export interface SessionCutoffCache {
  readonly backend: 'redis' | 'memory';
  get(userId: string): Promise<SessionCutoff | undefined>;
  fill(userId: string, value: SessionCutoff): Promise<void>;
  set(userId: string, value: SessionCutoff): Promise<void>;
}
