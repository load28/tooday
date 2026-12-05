import type { RedisClient } from 'bun';

/**
 * 사용자별 SSE 연결 슬롯 — 모든 Pod가 공유한다(T060).
 *
 * 인스턴스 로컬 카운트(ConnectionLimiter)는 Pod마다 따로라, Pod가 N개면 실제 상한이 N배가 된다.
 * Redis에 사용자별 sorted set을 두고 연결마다 임대(lease)를 넣는다. 점수는 만료 시각이며 ping 주기마다
 * 연장한다. Pod가 죽어 release가 오지 않아도 임대는 만료되어 회수된다.
 */
export interface SseSlotStore {
  /** 슬롯을 잡으면 true, 상한이면 false. 저장소 장애는 던진다(호출부가 허용으로 처리한다). */
  acquire(userId: string, leaseId: string, max: number): Promise<boolean>;
  renew(userId: string, leaseId: string): Promise<void>;
  release(userId: string, leaseId: string): Promise<void>;
}

export const SSE_SLOT_KEY_PREFIX = 'sse:';
/** 임대 수명. ping 주기(25초)의 두 배보다 길게 둬 한 번 늦어도 끊기지 않는다. */
export const DEFAULT_SSE_SLOT_TTL_MS = 60_000;
export const DEFAULT_SSE_SLOT_TIMEOUT_MS = 250;

// 시각은 Redis 서버 시계(TIME)로 잡아 Pod 간 시계 차이에 흔들리지 않게 한다.
const NOW_MS = `
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
`;

const ACQUIRE_SCRIPT = `${NOW_MS}
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then
  return 0
end
redis.call('ZADD', KEYS[1], now + tonumber(ARGV[3]), ARGV[1])
redis.call('PEXPIRE', KEYS[1], ARGV[3])
return 1
`;

const RENEW_SCRIPT = `${NOW_MS}
redis.call('ZADD', KEYS[1], 'XX', now + tonumber(ARGV[2]), ARGV[1])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1
`;

export class RedisSseSlotStore implements SseSlotStore {
  private readonly ttlMs: number;
  private readonly timeoutMs: number;

  constructor(
    private readonly redis: Pick<RedisClient, 'send'>,
    { ttlMs = DEFAULT_SSE_SLOT_TTL_MS, timeoutMs = DEFAULT_SSE_SLOT_TIMEOUT_MS }: { ttlMs?: number; timeoutMs?: number } = {},
  ) {
    this.ttlMs = ttlMs;
    this.timeoutMs = timeoutMs;
  }

  async acquire(userId: string, leaseId: string, max: number): Promise<boolean> {
    const reply = await this.send('EVAL', [ACQUIRE_SCRIPT, '1', this.key(userId), leaseId, String(max), String(this.ttlMs)]);
    return Number(reply) === 1;
  }

  async renew(userId: string, leaseId: string): Promise<void> {
    await this.send('EVAL', [RENEW_SCRIPT, '1', this.key(userId), leaseId, String(this.ttlMs)]);
  }

  async release(userId: string, leaseId: string): Promise<void> {
    await this.send('ZREM', [this.key(userId), leaseId]);
  }

  private key(userId: string): string {
    return `${SSE_SLOT_KEY_PREFIX}${userId}`;
  }

  private async send(command: string, args: string[]): Promise<unknown> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`sse slot redis timeout (${this.timeoutMs}ms)`)), this.timeoutMs);
    });
    try {
      return await Promise.race([this.redis.send(command, args), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
