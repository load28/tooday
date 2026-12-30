import type { RedisClient } from 'bun';
import type { SessionCutoff } from '#bff/modules/auth/ports';
import type { SessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache/cache';
import {
  assertWritableCutoff,
  decodeSessionCutoff,
  encodeSessionCutoff,
} from '#bff/modules/auth/session-cutoff-cache/cutoff-value';
import { redisScript } from '#bff/platform/redis/script';
import { withTimeout } from '#bff/platform/timeout';

/** Redis 키 접두사 — `svs:{userId}` */
export const SESSION_CUTOFF_KEY_PREFIX = 'svs:';
/** Redis 명령 응답 대기 상한 — 넘기면 DB로 폴백한다(T052 v1.3, T051 레이트 리밋과 같은 250ms) */
export const DEFAULT_SESSION_CUTOFF_REDIS_TIMEOUT_MS = 250;

/**
 * set을 원자적으로 — 현재 값을 읽어 단조 규칙(삭제 유지, 더 이른 cutoff로 후퇴 금지)을 지키며 덮는다.
 * newValue는 새 값('x' 또는 숫자)이다.
 */
const WRITE_SCRIPT = redisScript({
  keys: ['cutoffKey'],
  args: ['newValue', 'ttlMs'],
  lua: `
local cur = redis.call('GET', cutoffKey)
if cur == 'x' then
  redis.call('PEXPIRE', cutoffKey, ttlMs)
  return 0
end
if newValue ~= 'x' and cur and cur ~= 'n' then
  local c = tonumber(cur)
  local n = tonumber(newValue)
  if c and n and c > n then
    redis.call('PEXPIRE', cutoffKey, ttlMs)
    return 0
  end
end
redis.call('SET', cutoffKey, newValue, 'PX', ttlMs)
return 1
`,
});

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
    await WRITE_SCRIPT.run((command, args) => this.send(command, args), {
      cutoffKey: this.key(userId),
      newValue: encodeSessionCutoff(value),
      ttlMs: this.ttlMs,
    });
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
