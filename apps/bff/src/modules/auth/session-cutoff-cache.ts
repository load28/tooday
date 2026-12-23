import type { User } from '@tooday/shared';
import type { RedisClient } from 'bun';
import type {
  CreateUserInput,
  DeleteAccountInput,
  ReplacedPassword,
  ReplacePasswordInput,
  SessionCutoff,
  SetSessionsValidAfterInput,
  UserStore,
  VerifiedCredentials,
  VerifiedPassword,
  VerifySignupInput,
} from '#bff/modules/auth/ports';
import { createThrottledWarn, type ThrottledWarn } from '#bff/platform/log-throttle';
import { errorMessage, type Logger } from '#bff/platform/logging';
import { redisScript } from '#bff/platform/redis/script';
import { withTimeout } from '#bff/platform/timeout';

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

/** Redis 키 접두사 — `svs:{userId}` */
export const SESSION_CUTOFF_KEY_PREFIX = 'svs:';
/** Redis가 없을 때 인스턴스 LRU 최대 항목 수 */
export const SESSION_CUTOFF_LRU_MAX_ENTRIES = 50_000;
/** Redis 명령 응답 대기 상한 — 넘기면 DB로 폴백한다(T052 v1.3, T051 레이트 리밋과 같은 250ms) */
export const DEFAULT_SESSION_CUTOFF_REDIS_TIMEOUT_MS = 250;
/**
 * 캐시 쓰기 실패 시 재시도 간격 — 합계 약 25.4초로 Redis TTL(30초 이하) 안에 끝난다 (T052 v1.3).
 * 재시도는 DB의 최신 값을 다시 읽어 쓰므로, 늦게 도착해도 단조 규칙이 더 새 값을 되돌리지 않는다.
 */
export const SESSION_CUTOFF_WRITE_RETRY_DELAYS_MS = [200, 400, 800, 1_600, 3_200, 6_400, 12_800] as const;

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
const WRITE_SCRIPT = redisScript(`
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
`);

/** Redis 구현 — 모든 인스턴스가 같은 값을 본다. 다른 인스턴스의 변경도 단조 SET 즉시 반영된다. */
export class RedisSessionCutoffCache implements SessionCutoffCache {
  readonly backend = 'redis' as const;
  private readonly timeoutMs: number;

  constructor(
    private readonly redis: Pick<RedisClient, 'send'>,
    private readonly ttlMs: number,
    timeoutMs = DEFAULT_SESSION_CUTOFF_REDIS_TIMEOUT_MS,
  ) {
    this.timeoutMs = timeoutMs;
  }

  async get(userId: string): Promise<SessionCutoff | undefined> {
    const raw = await this.send('GET', [this.key(userId)]);
    return decodeSessionCutoff(typeof raw === 'string' ? raw : null);
  }

  async fill(userId: string, value: SessionCutoff): Promise<void> {
    await this.send('SET', [this.key(userId), encodeSessionCutoff(value), 'PX', String(this.ttlMs), 'NX']);
  }

  async set(userId: string, value: SessionCutoff): Promise<void> {
    assertWritableCutoff(value);
    await WRITE_SCRIPT.run(
      (command, args) => this.send(command, args),
      [this.key(userId)],
      [encodeSessionCutoff(value), String(this.ttlMs)],
    );
  }

  private key(userId: string): string {
    return `${SESSION_CUTOFF_KEY_PREFIX}${userId}`;
  }

  private send(command: string, args: string[]): Promise<unknown> {
    return withTimeout(
      this.redis.send(command, args),
      this.timeoutMs,
      () => new Error(`session cutoff redis timeout (${this.timeoutMs}ms)`),
    );
  }
}

interface LruEntry {
  value: SessionCutoff;
  expiresAt: number;
}

/** Redis가 없을 때의 인스턴스 로컬 LRU — 같은 인스턴스 변경은 즉시, 다른 인스턴스는 TTL 이내로 반영된다. */
export class LruSessionCutoffCache implements SessionCutoffCache {
  readonly backend = 'memory' as const;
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

export function createSessionCutoffCache({ redis, ttlMs }: { redis: RedisClient | null; ttlMs: number }): SessionCutoffCache {
  return redis ? new RedisSessionCutoffCache(redis, ttlMs) : new LruSessionCutoffCache({ ttlMs });
}

export interface CachedSessionCutoffUserStoreOptions {
  logger?: Pick<Logger, 'warn' | 'error'>;
  /** 테스트에서 재시도 간격을 줄이기 위한 주입점 */
  writeRetryDelaysMs?: readonly number[];
}

const silentLogger: Pick<Logger, 'warn' | 'error'> = { warn: () => {}, error: () => {} };

/**
 * UserStore 데코레이터 — getSessionCutoff를 캐시로 감싸고, cutoff를 바꾸는 쓰기(replacePassword,
 * setSessionsValidAfter, deleteAccount)가 실제로 바꾼 뒤에는 새 값을 단조 규칙으로 덮어쓴다. 나머지 메서드는 그대로 위임한다. (T052 C, v1.3)
 *
 * - 읽기: 캐시 → 미스면 DB 값을 바로 돌려주고 fill(NX)은 기다리지 않는다. 캐시 조회가 실패·타임아웃이면 DB로 폴백한다.
 *   DB까지 실패하면 그대로 던져 checkSession이 unverifiable(503)로 거부한다(fail-closed).
 * - 변경: DB 쓰기는 반드시 성공하고, 캐시 쓰기가 실패해도 요청은 성공한다. 실패는 error 로그를 남기고
 *   DB의 최신 값으로 백오프 재시도한다(단조 쓰기라 늦게 도착해도 더 새 값을 되돌리지 않는다).
 */
export class CachedSessionCutoffUserStore implements UserStore {
  private readonly inner: UserStore;
  private readonly cache: SessionCutoffCache;
  private readonly logger: Pick<Logger, 'warn' | 'error'>;
  private readonly retryDelays: readonly number[];
  private readonly warnThrottled: ThrottledWarn<'session_cutoff_cache_error'>;

  constructor(inner: UserStore, cache: SessionCutoffCache, options: CachedSessionCutoffUserStoreOptions = {}) {
    this.inner = inner;
    this.cache = cache;
    this.logger = options.logger ?? silentLogger;
    this.retryDelays = options.writeRetryDelaysMs ?? SESSION_CUTOFF_WRITE_RETRY_DELAYS_MS;
    this.warnThrottled = createThrottledWarn({ logger: this.logger });
  }

  create(input: CreateUserInput): Promise<User> {
    return this.inner.create(input);
  }

  verifySignup(input: VerifySignupInput): Promise<VerifiedCredentials | null> {
    return this.inner.verifySignup(input);
  }

  verifyCredentials(input: { email: string; password: string }): Promise<VerifiedCredentials | null> {
    return this.inner.verifyCredentials(input);
  }

  verifyPasswordById(input: { userId: string; password: string }): Promise<VerifiedPassword | null> {
    return this.inner.verifyPasswordById(input);
  }

  isPasswordCurrent(verified: VerifiedPassword): Promise<boolean> {
    return this.inner.isPasswordCurrent(verified);
  }

  async replacePassword(input: ReplacePasswordInput): Promise<ReplacedPassword | null> {
    const replaced = await this.inner.replacePassword(input);
    if (replaced) {
      await this.writeThrough(replaced.verified.userId, { exists: true, validAfterSeconds: replaced.validAfterSeconds });
    }
    return replaced;
  }

  async deleteAccount(input: DeleteAccountInput): Promise<boolean> {
    const deleted = await this.inner.deleteAccount(input);
    if (deleted) await this.writeThrough(input.verified.userId, { exists: false, validAfterSeconds: null });
    return deleted;
  }

  async getSessionCutoff(userId: string): Promise<SessionCutoff> {
    try {
      const cached = await this.cache.get(userId);
      if (cached) return cached;
    } catch (error) {
      this.logCacheError('read', error);
    }
    const fresh = await this.inner.getSessionCutoff(userId);
    this.cache.fill(userId, fresh).catch((error: unknown) => this.logCacheError('fill', error));
    return fresh;
  }

  async setSessionsValidAfter(input: SetSessionsValidAfterInput): Promise<void> {
    await this.inner.setSessionsValidAfter(input);
    await this.writeThrough(input.userId, { exists: true, validAfterSeconds: input.validAfterSeconds });
  }

  private async writeThrough(userId: string, cutoff: SessionCutoff): Promise<void> {
    try {
      await this.cache.set(userId, cutoff);
    } catch (error) {
      // 캐시에 옛 값이 남으면 다른 인스턴스가 TTL 동안 옛 토큰을 받아 줄 수 있다 — 요청은 성공시키고 재시도한다
      this.logger.error('session_cutoff_cache_write_failed', {
        userId,
        backend: this.cache.backend,
        message: errorMessage(error),
      });
      this.scheduleRetry(userId, 0);
    }
  }

  private scheduleRetry(userId: string, attempt: number): void {
    const delay = this.retryDelays[attempt];
    if (delay === undefined) {
      this.logger.error('session_cutoff_cache_write_gave_up', { userId, attempts: attempt });
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const latest = await this.inner.getSessionCutoff(userId);
        // 덮을 cutoff도 삭제 표시도 없으면(가입 직후) 쓰지 않는다
        if (latest.exists && latest.validAfterSeconds === null) return;
        await this.cache.set(userId, latest);
      } catch {
        this.scheduleRetry(userId, attempt + 1);
      }
    }, delay);
    timer.unref?.();
  }

  /** 캐시 장애 경고는 1분에 한 번 — read·fill은 원인(캐시 Redis)이 같아 창 하나를 같이 쓴다 */
  private logCacheError(op: 'read' | 'fill', error: unknown): void {
    this.warnThrottled('session_cutoff_cache_error', {
      op,
      backend: this.cache.backend,
      fallback: 'database',
      message: errorMessage(error),
    });
  }
}
