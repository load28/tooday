import type { User } from '@tooday/shared';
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
import type { SessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache/cache';
import { createThrottledWarn, type ThrottledWarn } from '#bff/platform/log-throttle';
import { errorMessage, type Logger } from '#bff/platform/logging';

/**
 * 캐시 쓰기 실패 시 재시도 간격 — 합계 약 25.4초로 Redis TTL(30초 이하) 안에 끝난다 (T052 v1.3).
 * 재시도는 DB의 최신 값을 다시 읽어 쓰므로, 늦게 도착해도 단조 규칙이 더 새 값을 되돌리지 않는다.
 */
export const SESSION_CUTOFF_WRITE_RETRY_DELAYS_MS = [200, 400, 800, 1_600, 3_200, 6_400, 12_800] as const;

export interface CachedSessionCutoffUserStoreOptions {
  logger: Pick<Logger, 'warn' | 'error'>;
  /** 테스트에서 재시도 간격을 줄이기 위한 주입점 */
  writeRetryDelaysMs?: readonly number[];
}

/**
 * UserStore 데코레이터 — getSessionCutoff를 캐시로 감싸고, cutoff를 바꾸는 쓰기(replacePassword,
 * setSessionsValidAfter, deleteAccount)가 실제로 바꾼 뒤에는 새 값을 단조 규칙으로 덮어쓴다. 나머지 메서드는 그대로 위임한다. (T052 C, v1.3)
 *
 * - 읽기: 캐시 → 미스면 DB 값을 바로 돌려주고 fill(NX)은 기다리지 않는다. 캐시 조회가 실패·타임아웃이면 DB로 폴백한다.
 *   DB까지 실패하면 그대로 던져 checkSession이 unverifiable로 거부한다(fail-closed).
 * - 변경: DB 쓰기는 반드시 성공하고, 캐시 쓰기가 실패해도 요청은 성공한다. 실패는 error 로그를 남기고
 *   DB의 최신 값으로 백오프 재시도한다(단조 쓰기라 늦게 도착해도 더 새 값을 되돌리지 않는다).
 */
export class CachedSessionCutoffUserStore implements UserStore {
  private readonly inner: UserStore;
  private readonly cache: SessionCutoffCache;
  private readonly logger: Pick<Logger, 'warn' | 'error'>;
  private readonly retryDelays: readonly number[];
  private readonly warnThrottled: ThrottledWarn<'session_cutoff_cache_error'>;

  constructor(inner: UserStore, cache: SessionCutoffCache, options: CachedSessionCutoffUserStoreOptions) {
    this.inner = inner;
    this.cache = cache;
    this.logger = options.logger;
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
