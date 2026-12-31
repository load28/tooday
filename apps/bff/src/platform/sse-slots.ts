import type { RedisClient } from 'bun';
import { type RedisSend, redisScript } from '#bff/platform/redis/script';
import { withTimeout } from '#bff/platform/timeout';

export interface SseSlot {
  userId: string;
  connectionId: string;
  leaseId: string;
}

export interface SseSlotAcquisition {
  held: boolean;
  takenOverLeaseIds: string[];
}

/**
 * 사용자별 SSE 연결 슬롯 — 모든 Pod가 공유한다(T060).
 *
 * 인스턴스 로컬 카운트(ConnectionLimiter)는 Pod마다 따로라, Pod가 N개면 실제 상한이 N배가 된다.
 * Redis에 사용자별 sorted set을 두고 연결마다 임대(lease)를 넣는다. 점수는 만료 시각이며 ping 주기마다
 * 연장한다. Pod가 죽어 release가 오지 않아도 임대는 만료되어 회수된다.
 */
export interface SseSlotStore {
  /** 슬롯을 잡으면 held가 true, 상한이면 false. 저장소 장애는 던진다(호출부가 허용으로 처리한다). */
  acquire(slot: SseSlot, max: number): Promise<SseSlotAcquisition>;
  renew(slot: SseSlot, max: number): Promise<boolean>;
  release(slot: SseSlot): Promise<void>;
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

const SEAT_LUA = `${NOW_MS}
redis.call('ZREMRANGEBYSCORE', slotsKey, '-inf', now)
local isSeated = redis.call('ZSCORE', slotsKey, member)
local otherLeaseIds = {}
for _, held in ipairs(redis.call('ZRANGE', slotsKey, 0, -1)) do
  if held ~= member and string.sub(held, 1, #connectionPrefix) == connectionPrefix then
    table.insert(otherLeaseIds, string.sub(held, #connectionPrefix + 1))
  end
end
local function sit()
  if not isSeated and redis.call('ZCARD', slotsKey) >= tonumber(max) then return 0 end
  redis.call('ZADD', slotsKey, now + tonumber(ttlMs), member)
  redis.call('PEXPIRE', slotsKey, ttlMs)
  return 1
end
`;

const SEAT_VALUES = {
  keys: ['slotsKey'],
  args: ['member', 'connectionPrefix', 'max', 'ttlMs'],
} as const;

const ACQUIRE_SCRIPT = redisScript({
  ...SEAT_VALUES,
  lua: `${SEAT_LUA}
for _, leaseId in ipairs(otherLeaseIds) do redis.call('ZREM', slotsKey, connectionPrefix .. leaseId) end
return {sit(), otherLeaseIds}
`,
});

const RENEW_SCRIPT = redisScript({
  ...SEAT_VALUES,
  lua: `${SEAT_LUA}
if #otherLeaseIds > 0 then return 0 end
return sit()
`,
});

const slotsKeyOf = ({ userId }: SseSlot): string => `${SSE_SLOT_KEY_PREFIX}${userId}`;
const connectionPrefixOf = ({ connectionId }: SseSlot): string => `${connectionId}:`;
const memberOf = (slot: SseSlot): string => `${connectionPrefixOf(slot)}${slot.leaseId}`;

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

  async acquire(slot: SseSlot, max: number): Promise<SseSlotAcquisition> {
    const [held, takenOverLeaseIds] = (await ACQUIRE_SCRIPT.run(this.send, this.seatValues(slot, max))) as [number, string[]];
    return { held: held === 1, takenOverLeaseIds };
  }

  async renew(slot: SseSlot, max: number): Promise<boolean> {
    return (await RENEW_SCRIPT.run(this.send, this.seatValues(slot, max))) === 1;
  }

  async release(slot: SseSlot): Promise<void> {
    await this.send('ZREM', [slotsKeyOf(slot), memberOf(slot)]);
  }

  private seatValues(slot: SseSlot, max: number) {
    return {
      slotsKey: slotsKeyOf(slot),
      member: memberOf(slot),
      connectionPrefix: connectionPrefixOf(slot),
      max,
      ttlMs: this.ttlMs,
    };
  }

  private readonly send: RedisSend = (command, args) =>
    withTimeout(this.redis.send(command, args), this.timeoutMs, () => new Error(`sse slot redis timeout (${this.timeoutMs}ms)`));
}
