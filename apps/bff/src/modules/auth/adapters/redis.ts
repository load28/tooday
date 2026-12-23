import type { RedisClient } from 'bun';
import * as v from 'valibot';
import type { RefreshToken, RefreshTokenStore, RotateOptions } from '#bff/modules/auth/ports';
import {
  deriveSuccessorToken,
  generateRefreshToken,
  hashRefreshToken,
  newSuccessorToken,
} from '#bff/modules/auth/refresh-token';
import { newId } from '#bff/platform/ids';
import { type RedisSend, redisScript } from '#bff/platform/redis/script';

/**
 * 토큰 키에 저장하는 값. idle 만료는 키의 네이티브 TTL(PX)이 표현하므로 값에 담지 않고,
 * 회전해도 안 늘어나는 절대 만료(하드캡)와 세션 식별자·supersede 여부만 값으로 들고 다닌다.
 */
const storedTokenSchema = v.object({
  userId: v.string(),
  sessionId: v.string(),
  absoluteExpiresAt: v.number(),
  /** 회전으로 폐기됨(재사용 탐지 대상). 활성 토큰은 false. */
  superseded: v.boolean(),
  /** 세션 패밀리 최초 발급 시각(ms). 배포 전 레코드에는 없을 수 있다 */
  sessionCreatedAt: v.optional(v.number()),
  /** T063: 회전된 시각(ms). 재사용 유예 판단에 쓴다. 배포 전 레코드에는 없을 수 있다 */
  supersededAt: v.optional(v.number()),
  /** 갱신 키로 회전했을 때, 같은 키의 재시도에 같은 새 토큰을 다시 만들 재료. 원문은 없다 */
  successor: v.optional(v.object({ tokenHash: v.string(), refreshKeyHash: v.string(), seed: v.string() })),
});

type StoredToken = v.InferOutput<typeof storedTokenSchema>;

const scanReplySchema = v.tuple([v.string(), v.array(v.string())]);

const REVOKE_SESSION_LUA = `
local function revokeSession(sessKey, tokenPrefix)
  for _, hash in ipairs(redis.call('SMEMBERS', sessKey)) do
    redis.call('DEL', tokenPrefix .. hash)
  end
  redis.call('DEL', sessKey)
end
`;

const REVOKE_SESSION_SCRIPT = redisScript(`${REVOKE_SESSION_LUA}
revokeSession(KEYS[1], ARGV[1])
return 1
`);

/**
 * T063: 회전 전체(검사 → 옛 토큰 supersede → 새 토큰 기록 → 세션·사용자 인덱스 갱신)를 한 스크립트로 묶는다.
 * GET 뒤 SET 사이에 다른 Pod의 회전·폐기가 끼어들 수 없다.
 * - 이미 회전된 토큰: 같은 갱신 키로 회전했고 그 새 토큰이 아직 쓰이지 않았으면 'repeated'.
 *   그 밖에는 유예 시간 안이면 'grace'(세션 유지), 지나면 'reuse'(스크립트가 세션 폐기).
 * - 세션 키가 없으면(다른 Pod가 폐기) 'revoked' — 새 토큰을 쓰지 않아 폐기된 세션이 되살아나지 않는다.
 * - absolute 만료면 'expired'.
 * 반환: { 상태, 저장 값(JSON), 새 토큰의 남은 TTL(ms) }.
 * ElastiCache는 클러스터 모드 비활성(단일 샤드)을 전제로 한다 — 스크립트가 KEYS 밖의 키를 만든다.
 */
const ROTATE_SCRIPT = redisScript(`${REVOKE_SESSION_LUA}
local raw = redis.call('GET', KEYS[1])
if not raw then return { 'missing', '', '0' } end
local st = cjson.decode(raw)
local now = tonumber(ARGV[1])
local grace = tonumber(ARGV[2])
local sessKey = ARGV[3] .. st.sessionId
if st.superseded then
  local successor = st.successor
  if successor and successor.refreshKeyHash == ARGV[9] and redis.call('EXISTS', sessKey) == 1 then
    local nextKey = ARGV[8] .. successor.tokenHash
    local nextRaw = redis.call('GET', nextKey)
    if nextRaw and not cjson.decode(nextRaw).superseded then return { 'repeated', raw, tostring(redis.call('PTTL', nextKey)) } end
  end
  if st.supersededAt and (now - tonumber(st.supersededAt)) < grace then return { 'grace', raw, '0' } end
  revokeSession(sessKey, ARGV[8])
  return { 'reuse', raw, '0' }
end
if redis.call('EXISTS', sessKey) == 0 then return { 'revoked', raw, '0' } end
local absolute = tonumber(st.absoluteExpiresAt)
if absolute <= now then
  revokeSession(sessKey, ARGV[8])
  return { 'expired', raw, '0' }
end
st.superseded = true
st.supersededAt = now
if ARGV[9] ~= '' then st.successor = { tokenHash = ARGV[6], refreshKeyHash = ARGV[9], seed = ARGV[10] } end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 1 then ttl = 1 end
redis.call('SET', KEYS[1], cjson.encode(st), 'PX', ttl)
local px = math.min(tonumber(ARGV[4]), absolute - now)
if px < 1 then px = 1 end
local nextValue = cjson.encode({ userId = st.userId, sessionId = st.sessionId, absoluteExpiresAt = absolute, superseded = false, sessionCreatedAt = st.sessionCreatedAt or 0 })
redis.call('SET', ARGV[5], nextValue, 'PX', px)
local remainingAbsolute = absolute - now
redis.call('SADD', sessKey, ARGV[6])
redis.call('PEXPIRE', sessKey, remainingAbsolute)
local userKey = ARGV[7] .. st.userId
redis.call('SADD', userKey, st.sessionId)
if redis.call('PTTL', userKey) < remainingAbsolute then redis.call('PEXPIRE', userKey, remainingAbsolute) end
return { 'rotated', raw, tostring(px) }
`);

interface RepeatedRotation {
  token: string;
  refreshKey: string | undefined;
  stored: StoredToken;
}

function repeatedToken({ token, refreshKey, stored }: RepeatedRotation): string {
  if (refreshKey === undefined || !stored.successor) throw new Error('refresh rotate script repeated a rotation without a key');
  return deriveSuccessorToken({ token, refreshKey, seed: stored.successor.seed });
}

/** T063: 동시 갱신 유예 기본값(ms). 같은 브라우저의 두 탭이 거의 동시에 회전해도 세션을 폐기하지 않는다. */
export const DEFAULT_REFRESH_REUSE_GRACE_MS = 20_000;

const TOKEN_PREFIX = 'refresh:';
const SESSION_PREFIX = 'session:';
/** 사용자별 세션 인덱스(T051 D) — revokeAllForUser가 이 SET의 세션들을 일괄 폐기한다 */
const USER_SESSIONS_PREFIX = 'user-sessions:';

/**
 * RefreshTokenStore의 Redis 어댑터.
 *
 * - idle(슬라이딩)은 `SET ... PX`의 네이티브 TTL. 회전 시 키를 새로 쓰며 PX를 다시 건다.
 * - absolute(하드캡)는 값의 absoluteExpiresAt. 키 TTL이 이 상한을 넘지 않도록 매번 캡한다.
 * - 재사용 탐지: 세션별 토큰 해시 SET(session:*)을 유지해, 이미 supersede된 토큰이
 *   다시 제시되면 그 SET으로 세션 전체를 일괄 삭제한다.
 * - 만료 키는 Redis가 자동 evict하므로 deleteExpired 수동 스윕이 필요 없다(no-op).
 *
 * 토큰 원문 대신 해시를 키로 쓴다 — Redis 유출이 세션 탈취로 이어지지 않게 한다.
 */
export class RedisRefreshTokenStore implements RefreshTokenStore {
  private readonly redis: RedisClient;
  private readonly idleTtlMs: number;
  private readonly absoluteTtlMs: number;
  private readonly reuseGraceMs: number;
  private readonly send: RedisSend = (command, args) => this.redis.send(command, args);

  /** 테스트 전용 — SMEMBERS 직후·SREM 전에 끼워 넣어 경합을 재현한다 */
  private readonly onAfterReadUserSessions?: (sessionIds: string[]) => Promise<void>;

  constructor({
    redis,
    idleTtlMs,
    absoluteTtlMs,
    reuseGraceMs = 0,
    onAfterReadUserSessions,
  }: {
    redis: RedisClient;
    idleTtlMs: number;
    absoluteTtlMs: number;
    /** T063: 회전된 토큰이 이 시간 안에 다시 오면 재사용으로 보지 않는다(세션 유지, 회전만 거절). 기본 0. */
    reuseGraceMs?: number;
    onAfterReadUserSessions?: (sessionIds: string[]) => Promise<void>;
  }) {
    this.redis = redis;
    this.idleTtlMs = idleTtlMs;
    this.absoluteTtlMs = absoluteTtlMs;
    this.reuseGraceMs = reuseGraceMs;
    this.onAfterReadUserSessions = onAfterReadUserSessions;
  }

  private tokenKey(token: string): string {
    return `${TOKEN_PREFIX}${hashRefreshToken(token)}`;
  }

  private sessionKey(sessionId: string): string {
    return `${SESSION_PREFIX}${sessionId}`;
  }

  private userSessionsKey(userId: string): string {
    return `${USER_SESSIONS_PREFIX}${userId}`;
  }

  async issue(userId: string): Promise<RefreshToken> {
    const now = Date.now();
    return this.write({ userId, sessionId: newId(), absoluteExpiresAt: now + this.absoluteTtlMs, sessionCreatedAt: now, now });
  }

  async findRenewableUserId(token: string, refreshKey?: string): Promise<string | null> {
    const stored = await this.read(token);
    if (!stored) return null;
    const isRetry = refreshKey !== undefined && stored.successor?.refreshKeyHash === hashRefreshToken(refreshKey);
    return !stored.superseded || isRetry ? stored.userId : null;
  }

  async rotate(token: string, { refreshKey, onReuseDetected }: RotateOptions = {}): Promise<RefreshToken | null> {
    const now = Date.now();
    const next = newSuccessorToken({ token, refreshKey });
    const nextHash = hashRefreshToken(next.token);
    const reply = await ROTATE_SCRIPT.run(
      this.send,
      [this.tokenKey(token)],
      [
        String(now),
        String(this.reuseGraceMs),
        SESSION_PREFIX,
        String(this.idleTtlMs),
        `${TOKEN_PREFIX}${nextHash}`,
        nextHash,
        USER_SESSIONS_PREFIX,
        TOKEN_PREFIX,
        refreshKey === undefined ? '' : hashRefreshToken(refreshKey),
        next.seed ?? '',
      ],
    );
    const [status, raw, px] = (Array.isArray(reply) ? reply : []).map(String);
    // 키가 없으면 idle 만료(네이티브 evict)이거나 폐기됨. 유예 안의 재제시·이미 폐기된 세션은 세션을 건드리지 않고, absolute 만료는 스크립트가 세션을 폐기했다.
    if (status === 'missing' || status === 'grace' || status === 'revoked' || status === 'expired' || !raw) return null;
    const stored = v.parse(storedTokenSchema, JSON.parse(raw));
    // 유예가 지난 회전 토큰의 재제시 = 탈취 신호 → 스크립트가 세션 전체를 무효화했고, 여기선 알리기만 한다.
    if (status === 'reuse') {
      onReuseDetected?.({ userId: stored.userId, sessionId: stored.sessionId });
      return null;
    }
    if (status !== 'rotated' && status !== 'repeated') {
      throw new Error(`refresh rotate script returned an unexpected status: ${status}`);
    }
    return {
      token: status === 'rotated' ? next.token : repeatedToken({ token, refreshKey, stored }),
      userId: stored.userId,
      sessionId: stored.sessionId,
      expiresAt: now + Number(px),
      absoluteExpiresAt: stored.absoluteExpiresAt,
      sessionCreatedAt: stored.sessionCreatedAt ?? 0,
    };
  }

  async revoke(token: string): Promise<void> {
    const stored = await this.read(token);
    if (stored) await this.revokeSession(stored.sessionId);
  }

  async revokeAllForUser(userId: string): Promise<void> {
    const key = this.userSessionsKey(userId);
    const sessionIds = await this.redis.smembers(key);
    // 읽기와 제거 사이에 새로 발급된 세션을 인덱스에서 떨어뜨리지 않기 위해
    // SET 전체를 DEL하지 않고, 읽은 id만 SREM한다 (T051 D 리뷰).
    if (this.onAfterReadUserSessions) await this.onAfterReadUserSessions(sessionIds);
    for (const sessionId of sessionIds) {
      await this.revokeSession(sessionId);
    }
    if (sessionIds.length > 0) await this.redis.srem(key, ...sessionIds);
  }

  async revokeAll(): Promise<void> {
    // 세션 키를 먼저 지운다 — 라이브니스(EXISTS)와 회전 스크립트가 세션 키로 판정하므로 이 단계에서 모든 옛 세션이 끝난다.
    for (const prefix of [SESSION_PREFIX, TOKEN_PREFIX, USER_SESSIONS_PREFIX]) {
      await this.unlinkMatching(`${prefix}*`);
    }
  }

  async isSessionLive(sessionId: string): Promise<boolean> {
    // 세션 SET은 TTL=absolute라 폐기(del) 또는 absolute 만료 시 사라진다 → EXISTS 한 번으로 판정.
    return this.redis.exists(this.sessionKey(sessionId));
  }

  async deleteExpired(): Promise<number> {
    // 네이티브 TTL이 idle 만료 키를 자동 evict하고, PX를 absolute로 캡하므로 청소 대상이 없다.
    return 0;
  }

  private async read(token: string): Promise<StoredToken | null> {
    const raw = await this.redis.get(this.tokenKey(token));
    return raw ? v.parse(storedTokenSchema, JSON.parse(raw)) : null;
  }

  /** SCAN은 순회 내내 있던 키를 빠짐없이 돌려준다. 클러스터 모드 비활성(단일 샤드)을 전제로 한다. */
  private async unlinkMatching(pattern: string): Promise<void> {
    let cursor = '0';
    do {
      const [next, keys] = v.parse(scanReplySchema, await this.redis.send('SCAN', [cursor, 'MATCH', pattern, 'COUNT', '1000']));
      if (keys.length > 0) await this.redis.send('UNLINK', keys);
      cursor = next;
    } while (cursor !== '0');
  }

  private async revokeSession(sessionId: string): Promise<void> {
    await REVOKE_SESSION_SCRIPT.run(this.send, [this.sessionKey(sessionId)], [TOKEN_PREFIX]);
  }

  /** 새 토큰을 발급해 idle TTL(absolute 캡)로 저장하고 세션 SET에 등록한다 — issue와 rotate의 공통 경로. */
  private async write({
    userId,
    sessionId,
    absoluteExpiresAt,
    sessionCreatedAt,
    now,
  }: Omit<StoredToken, 'superseded'> & { now: number }): Promise<RefreshToken> {
    const token = generateRefreshToken();
    const hash = hashRefreshToken(token);
    // idle은 슬라이딩하되 키가 absolute 상한을 넘겨 살아있지 않도록 캡한다.
    const createdAt = sessionCreatedAt ?? now;
    const pxMs = Math.max(1, Math.min(this.idleTtlMs, absoluteExpiresAt - now));
    const value: StoredToken = { userId, sessionId, absoluteExpiresAt, superseded: false, sessionCreatedAt: createdAt };
    await this.redis.set(`${TOKEN_PREFIX}${hash}`, JSON.stringify(value), 'PX', pxMs);
    // 세션 SET에 등록하고, SET이 absolute까지는 살아있도록 TTL을 남은 absolute로 맞춘다.
    await this.redis.sadd(this.sessionKey(sessionId), hash);
    await this.redis.pexpire(this.sessionKey(sessionId), Math.max(1, absoluteExpiresAt - now));
    // 사용자 인덱스에 세션을 등록한다. 인덱스 TTL은 늘리기만 한다(더 긴 세션이 있으면 줄이지 않음) —
    // 폐기된 세션 id가 남아도 revokeSession은 멱등이라 무해하다.
    const userKey = this.userSessionsKey(userId);
    await this.redis.sadd(userKey, sessionId);
    const remaining = await this.redis.pttl(userKey);
    const wantMs = Math.max(1, absoluteExpiresAt - now);
    if (remaining < wantMs) await this.redis.pexpire(userKey, wantMs);
    return { token, userId, sessionId, expiresAt: now + pxMs, absoluteExpiresAt, sessionCreatedAt: createdAt };
  }
}
