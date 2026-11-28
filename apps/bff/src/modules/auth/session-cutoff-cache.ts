import type { CreateUserInput, UserStore } from '@bff/modules/auth/ports';
import type { User } from '@tooday/shared';
import type { RedisClient } from 'bun';

/** getSessionCutoff의 결과 — 캐시가 그대로 담는 값 */
export interface SessionCutoff {
  exists: boolean;
  validAfterSeconds: number | null;
}

/**
 * sessions_valid_after 캐시 (T052 C, v1.1). 인증 요청마다 하던 users 조회를 줄인다.
 * - fill: 미스 뒤 DB에서 읽은 값. 이미 값이 있으면 덮지 않는다(Redis: SET NX PX, LRU: 존재하면 no-op).
 *   다른 인스턴스가 먼저 새 cutoff를 써 넣은 뒤, 옛 DB 값을 읽은 쓰기가 늦게 도착해도 되돌리지 못한다.
 * - set: 비밀번호 변경·logoutAll·계정 삭제 직후 덮어쓴다(삭제가 아니라 SET). 더 이른 cutoff로
 *   되돌리지 않고, 삭제 표시('x')는 끝까지 유지한다(재시도·동시 쓰기의 순서가 뒤바뀌어도 안전).
 */
export interface SessionCutoffCache {
  get(userId: string): Promise<SessionCutoff | undefined>;
  fill(userId: string, value: SessionCutoff): Promise<void>;
  set(userId: string, value: SessionCutoff): Promise<void>;
}

/** Redis 키 접두사 — `svs:{userId}` */
export const SESSION_CUTOFF_KEY_PREFIX = 'svs:';
/** Redis가 없을 때 인스턴스 LRU 최대 항목 수 */
export const SESSION_CUTOFF_LRU_MAX_ENTRIES = 50_000;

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

function assertWritableCutoff(value: SessionCutoff): void {
  if (value.exists && value.validAfterSeconds === null) {
    throw new Error('session cutoff write requires a cutoff or a deletion');
  }
}

/**
 * set을 원자적으로 — 현재 값을 읽어 단조 규칙(삭제 유지, 더 이른 cutoff로 후퇴 금지)을 지키며 덮는다.
 * KEYS[1]=키, ARGV[1]=새 값('x' 또는 숫자), ARGV[2]=TTL(ms).
 */
const WRITE_SCRIPT = `
local cur = redis.call('GET', KEYS[1])
local new = ARGV[1]
if cur == 'x' then
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
  return 0
end
if new ~= 'x' and cur and cur ~= 'n' then
  local c = tonumber(cur)
  local n = tonumber(new)
  if c and n and c > n then
    redis.call('PEXPIRE', KEYS[1], ARGV[2])
    return 0
  end
end
redis.call('SET', KEYS[1], new, 'PX', ARGV[2])
return 1
`;

/** Redis 구현 — 모든 인스턴스가 같은 값을 본다. 다른 인스턴스의 변경도 단조 SET 즉시 반영된다. */
export class RedisSessionCutoffCache implements SessionCutoffCache {
  constructor(
    private readonly redis: RedisClient,
    private readonly ttlMs: number,
  ) {}

  async get(userId: string): Promise<SessionCutoff | undefined> {
    const raw = await this.redis.get(this.key(userId));
    return decodeSessionCutoff(raw);
  }

  async fill(userId: string, value: SessionCutoff): Promise<void> {
    await this.redis.send('SET', [this.key(userId), encodeSessionCutoff(value), 'PX', String(this.ttlMs), 'NX']);
  }

  async set(userId: string, value: SessionCutoff): Promise<void> {
    assertWritableCutoff(value);
    await this.redis.send('EVAL', [WRITE_SCRIPT, '1', this.key(userId), encodeSessionCutoff(value), String(this.ttlMs)]);
  }

  private key(userId: string): string {
    return `${SESSION_CUTOFF_KEY_PREFIX}${userId}`;
  }
}

interface LruEntry {
  value: SessionCutoff;
  expiresAt: number;
}

/** Redis가 없을 때의 인스턴스 로컬 LRU — 같은 인스턴스 변경은 즉시, 다른 인스턴스는 TTL 이내로 반영된다. */
export class LruSessionCutoffCache implements SessionCutoffCache {
  private readonly entries = new Map<string, LruEntry>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor({
    ttlMs,
    maxEntries = SESSION_CUTOFF_LRU_MAX_ENTRIES,
    now = Date.now,
  }: { ttlMs: number; maxEntries?: number; now?: () => number }) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.now = now;
  }

  get size(): number {
    return this.entries.size;
  }

  async get(userId: string): Promise<SessionCutoff | undefined> {
    const entry = this.live(userId);
    if (!entry) return undefined;
    // 최근 사용 순서로 옮긴다(Map은 삽입 순서를 유지한다)
    this.entries.delete(userId);
    this.entries.set(userId, entry);
    return entry.value;
  }

  async fill(userId: string, value: SessionCutoff): Promise<void> {
    if (this.live(userId)) return;
    this.store(userId, value);
  }

  async set(userId: string, value: SessionCutoff): Promise<void> {
    assertWritableCutoff(value);
    const current = this.live(userId);
    if (!shouldReplaceCutoff(current?.value, value)) {
      if (current) this.store(userId, current.value);
      return;
    }
    this.store(userId, value);
  }

  private live(userId: string): LruEntry | undefined {
    const entry = this.entries.get(userId);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(userId);
      return undefined;
    }
    return entry;
  }

  private store(userId: string, value: SessionCutoff): void {
    this.entries.delete(userId);
    this.entries.set(userId, { value, expiresAt: this.now() + this.ttlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }
}

/**
 * UserStore 데코레이터 — getSessionCutoff를 캐시로 감싸고, cutoff를 바꾸는 쓰기(setSessionsValidAfter,
 * deleteById) 뒤에는 새 값을 단조 규칙으로 덮어쓴다. 나머지 메서드는 그대로 위임한다.
 *
 * 캐시 조회·쓰기 실패는 DB로 폴백한다 — DB 조회가 실패하면 기존처럼 예외가 올라가 인증이 거부된다(fail-closed).
 */
export class CachedSessionCutoffUserStore implements UserStore {
  constructor(
    private readonly inner: UserStore,
    private readonly cache: SessionCutoffCache,
    private readonly onCacheError: (error: unknown) => void = () => {},
  ) {}

  create(input: CreateUserInput): Promise<User> {
    return this.inner.create(input);
  }

  verifyCredentials(input: { email: string; password: string }): Promise<User | null> {
    return this.inner.verifyCredentials(input);
  }

  verifyPasswordById(input: { userId: string; password: string }): Promise<boolean> {
    return this.inner.verifyPasswordById(input);
  }

  updatePassword(input: { userId: string; newPassword: string }): Promise<void> {
    return this.inner.updatePassword(input);
  }

  async deleteById(userId: string): Promise<boolean> {
    const deleted = await this.inner.deleteById(userId);
    await this.safely(() => this.cache.set(userId, { exists: false, validAfterSeconds: null }));
    return deleted;
  }

  async getSessionCutoff(userId: string): Promise<SessionCutoff> {
    const cached = await this.safely(() => this.cache.get(userId));
    if (cached) return cached;
    const fresh = await this.inner.getSessionCutoff(userId);
    await this.safely(() => this.cache.fill(userId, fresh));
    return fresh;
  }

  async setSessionsValidAfter(userId: string, validAfterSeconds: number): Promise<void> {
    await this.inner.setSessionsValidAfter(userId, validAfterSeconds);
    await this.safely(() => this.cache.set(userId, { exists: true, validAfterSeconds }));
  }

  private async safely<T>(operation: () => Promise<T>): Promise<T | undefined> {
    try {
      return await operation();
    } catch (error) {
      this.onCacheError(error);
      return undefined;
    }
  }
}
