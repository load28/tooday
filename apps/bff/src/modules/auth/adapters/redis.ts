import type { RedisClient } from 'bun';
import * as v from 'valibot';
import type { RefreshToken, RefreshTokenStore, RotateOptions } from '#bff/modules/auth/ports';
import {
  deriveSuccessorToken,
  hashRefreshToken,
  isRefreshTokenExpired,
  newChildRefreshToken,
  newSessionRefreshToken,
  newSuccessorToken,
  sessionIdOfToken,
} from '#bff/modules/auth/refresh-token';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { type RedisSend, redisScript } from '#bff/platform/redis/script';

/**
 * 토큰 키에 저장하는 값. idle 만료는 키의 네이티브 TTL(PX)이 표현하므로 값에 담지 않고,
 * 회전해도 안 늘어나는 절대 만료(하드캡)와 세션 식별자·supersede 여부만 값으로 들고 다닌다.
 */
const storedTokenSchema = v.object({
  userId: v.string(),
  sessionId: v.string(),
  parentSessionId: v.optional(v.string()),
  absoluteExpiresAt: v.number(),
  /** 회전으로 폐기됨(재사용 탐지 대상). 활성 토큰은 false. */
  superseded: v.boolean(),
  /** 세션 패밀리 최초 발급 시각(ms). 배포 전 레코드에는 없을 수 있다 */
  sessionCreatedAt: v.optional(v.number()),
  /** T063: 회전된 시각(ms). 재사용 유예 판단에 쓴다. 배포 전 레코드에는 없을 수 있다 */
  supersededAt: v.optional(v.number()),
  successor: v.optional(v.object({ tokenHash: v.string(), refreshKeyHash: v.string(), seed: v.string() })),
});

type StoredToken = v.InferOutput<typeof storedTokenSchema>;

function storedValue({ userId, sessionId, parentSessionId, absoluteExpiresAt, sessionCreatedAt }: RefreshToken): string {
  const stored: StoredToken = {
    userId,
    sessionId,
    parentSessionId: parentSessionId ?? undefined,
    absoluteExpiresAt,
    superseded: false,
    sessionCreatedAt,
  };
  return JSON.stringify(stored);
}

const scanReplySchema = v.tuple([v.string(), v.array(v.string())]);

const REVOKE_SESSION_LUA = `
local function endSession(sessKey, userKey, sessionId)
  for _, hash in ipairs(redis.call('SMEMBERS', sessKey)) do
    redis.call('DEL', tokenPrefix .. hash)
  end
  redis.call('SREM', userKey, sessionId)
  return redis.call('DEL', sessKey)
end
local function endChild(childKey, userKey)
  local child = redis.call('GET', childKey)
  if child then endSession(sessionPrefix .. child, userKey, child) end
  redis.call('DEL', childKey)
end
local function revokeSession(sessKey, userKey, sessionId)
  endChild(childPrefix .. sessionId, userKey)
  return endSession(sessKey, userKey, sessionId)
end
`;

const ADD_TOKEN_LUA = `
local function dropEnded(setKey, memberPrefix, checkCount)
  for _, member in ipairs(redis.call('SRANDMEMBER', setKey, checkCount)) do
    if redis.call('EXISTS', memberPrefix .. member) == 0 then redis.call('SREM', setKey, member) end
  end
end
local function addToken(t)
  redis.call('SET', t.key, t.value, 'PX', t.px)
  redis.call('SADD', t.sessKey, t.hash)
  redis.call('PEXPIRE', t.sessKey, t.px)
  redis.call('SADD', t.userKey, t.sessionId)
  if redis.call('PTTL', t.userKey) < t.px then redis.call('PEXPIRE', t.userKey, t.px) end
end
`;

const ISSUE_SCRIPT = redisScript({
  keys: ['tokenKey', 'sessKey', 'userKey'],
  args: ['value', 'px', 'hash', 'sessionId', 'sessionPrefix', 'checkCount'],
  lua: `${ADD_TOKEN_LUA}
dropEnded(userKey, sessionPrefix, checkCount)
addToken({
  key = tokenKey, hash = hash, value = value, px = tonumber(px),
  sessKey = sessKey, sessionId = sessionId, userKey = userKey,
})
return 1
`,
});

const REVOKE_SESSION_SCRIPT = redisScript({
  keys: ['sessKey', 'userKey'],
  args: ['tokenPrefix', 'sessionId', 'sessionPrefix', 'childPrefix'],
  lua: `${REVOKE_SESSION_LUA}
return revokeSession(sessKey, userKey, sessionId)
`,
});

const ISSUE_CHILD_SCRIPT = redisScript({
  keys: ['parentSessKey', 'childKey', 'tokenKey', 'sessKey', 'userKey'],
  args: ['value', 'px', 'hash', 'sessionId', 'sessionPrefix', 'tokenPrefix', 'childPrefix', 'childKeyPx', 'checkCount'],
  lua: `${REVOKE_SESSION_LUA}${ADD_TOKEN_LUA}
if redis.call('EXISTS', parentSessKey) == 0 then return 0 end
endChild(childKey, userKey)
dropEnded(userKey, sessionPrefix, checkCount)
addToken({
  key = tokenKey, hash = hash, value = value, px = tonumber(px),
  sessKey = sessKey, sessionId = sessionId, userKey = userKey,
})
redis.call('SET', childKey, sessionId, 'PX', childKeyPx)
return 1
`,
});

/**
 * T063: 회전 전체(검사 → 옛 토큰 supersede → 새 토큰 기록 → 세션·사용자 인덱스 갱신)를 한 스크립트로 묶는다.
 * GET 뒤 SET 사이에 다른 Pod의 회전·폐기가 끼어들 수 없다.
 * - 세션 키가 없거나(다른 Pod가 폐기) 앱 세션의 키가 없으면(T416) 'revoked' — 새 토큰을 쓰지 않아 폐기된 세션이 되살아나지 않는다.
 * - absolute 만료면 'expired'.
 * - 이미 회전된 토큰: 같은 갱신 키로 회전했고 그 새 토큰이 아직 쓰이지 않았으면 'repeated'.
 *   그 밖에는 유예 시간 안이면 'grace'(세션 유지), 지나면 'reuse'(스크립트가 세션 폐기).
 * 반환: { 상태, 저장 값(JSON), 새 토큰의 남은 TTL(ms) }.
 * ElastiCache는 클러스터 모드 비활성(단일 샤드)을 전제로 한다 — 스크립트가 KEYS 밖의 키를 만든다.
 */
const ROTATE_SCRIPT = redisScript({
  keys: ['tokenKey'],
  args: [
    'nowMs',
    'graceMs',
    'sessionPrefix',
    'idleTtlMs',
    'nextTokenKey',
    'nextHash',
    'userSessionsPrefix',
    'tokenPrefix',
    'refreshKeyHash',
    'nextSeed',
    'checkCount',
    'childPrefix',
  ],
  lua: `${REVOKE_SESSION_LUA}${ADD_TOKEN_LUA}
local raw = redis.call('GET', tokenKey)
if not raw then return { 'missing', '', '0' } end
local st = cjson.decode(raw)
local now = tonumber(nowMs)
local grace = tonumber(graceMs)
local sessKey = sessionPrefix .. st.sessionId
local userKey = userSessionsPrefix .. st.userId
if redis.call('EXISTS', sessKey) == 0 then return { 'revoked', raw, '0' } end
if st.parentSessionId and redis.call('EXISTS', sessionPrefix .. st.parentSessionId) == 0 then
  revokeSession(sessKey, userKey, st.sessionId)
  return { 'revoked', raw, '0' }
end
local absolute = tonumber(st.absoluteExpiresAt)
if absolute <= now then
  revokeSession(sessKey, userKey, st.sessionId)
  return { 'expired', raw, '0' }
end
if st.superseded then
  local successor = st.successor
  if successor and successor.refreshKeyHash == refreshKeyHash then
    local nextKey = tokenPrefix .. successor.tokenHash
    local nextRaw = redis.call('GET', nextKey)
    if nextRaw and not cjson.decode(nextRaw).superseded then return { 'repeated', raw, tostring(redis.call('PTTL', nextKey)) } end
  end
  if st.supersededAt and (now - tonumber(st.supersededAt)) < grace then return { 'grace', raw, '0' } end
  revokeSession(sessKey, userKey, st.sessionId)
  return { 'reuse', raw, '0' }
end
st.superseded = true
st.supersededAt = now
if refreshKeyHash ~= '' then st.successor = { tokenHash = nextHash, refreshKeyHash = refreshKeyHash, seed = nextSeed } end
local px = math.min(tonumber(idleTtlMs), absolute - now)
if px < 1 then px = 1 end
redis.call('SET', tokenKey, cjson.encode(st), 'PX', px)
local nextValue = cjson.encode({ userId = st.userId, sessionId = st.sessionId, parentSessionId = st.parentSessionId, absoluteExpiresAt = absolute, superseded = false, sessionCreatedAt = st.sessionCreatedAt or 0 })
dropEnded(sessKey, tokenPrefix, checkCount)
addToken({
  key = nextTokenKey, hash = nextHash, value = nextValue, px = px,
  sessKey = sessKey, sessionId = st.sessionId, userKey = userKey,
})
return { 'rotated', raw, tostring(px) }
`,
});

const TOKEN_PREFIX = 'refresh:';
const SESSION_PREFIX = 'session:';
/** 사용자별 세션 인덱스(T051 D) — revokeAllForUser가 이 SET의 세션들을 일괄 폐기한다 */
const USER_SESSIONS_PREFIX = 'user-sessions:';
const SESSION_CHILD_PREFIX = 'session-child:';
const ENDED_CHECK_COUNT = 100;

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

  constructor({
    redis,
    idleTtlMs,
    absoluteTtlMs,
    reuseGraceMs,
  }: {
    redis: RedisClient;
    idleTtlMs: number;
    absoluteTtlMs: number;
    /** T063: 회전된 토큰이 이 시간 안에 다시 오면 재사용으로 보지 않는다(세션 유지, 회전만 거절). */
    reuseGraceMs: number;
  }) {
    this.redis = redis;
    this.idleTtlMs = idleTtlMs;
    this.absoluteTtlMs = absoluteTtlMs;
    this.reuseGraceMs = reuseGraceMs;
  }

  private tokenKey(tokenHash: string): string {
    return `${TOKEN_PREFIX}${tokenHash}`;
  }

  private sessionKey(sessionId: string): string {
    return `${SESSION_PREFIX}${sessionId}`;
  }

  private userSessionsKey(userId: string): string {
    return `${USER_SESSIONS_PREFIX}${userId}`;
  }

  async issue(userId: string): Promise<RefreshToken> {
    const now = Date.now();
    const issued = newSessionRefreshToken({ userId, now, idleTtlMs: this.idleTtlMs, absoluteTtlMs: this.absoluteTtlMs });
    const { token, sessionId, expiresAt } = issued;
    const hash = hashRefreshToken(token);
    await ISSUE_SCRIPT.run(this.send, {
      tokenKey: this.tokenKey(hash),
      sessKey: this.sessionKey(sessionId),
      userKey: this.userSessionsKey(userId),
      value: storedValue(issued),
      px: Math.max(1, expiresAt - now),
      hash,
      sessionId,
      sessionPrefix: SESSION_PREFIX,
      checkCount: ENDED_CHECK_COUNT,
    });
    return issued;
  }

  async issueChild(parentSessionId: string): Promise<RefreshToken | null> {
    const now = Date.now();
    const parent = await this.findSession(parentSessionId);
    if (!parent || parent.parentSessionId !== undefined) return null;
    const child = newChildRefreshToken({
      parent: { ...parent, sessionCreatedAt: parent.sessionCreatedAt ?? 0 },
      now,
      idleTtlMs: this.idleTtlMs,
    });
    if (isRefreshTokenExpired(child, now)) return null;
    const hash = hashRefreshToken(child.token);
    const written = await ISSUE_CHILD_SCRIPT.run(this.send, {
      parentSessKey: this.sessionKey(parentSessionId),
      childKey: `${SESSION_CHILD_PREFIX}${parentSessionId}`,
      tokenKey: this.tokenKey(hash),
      sessKey: this.sessionKey(child.sessionId),
      userKey: this.userSessionsKey(child.userId),
      value: storedValue(child),
      px: child.expiresAt - now,
      hash,
      sessionId: child.sessionId,
      sessionPrefix: SESSION_PREFIX,
      tokenPrefix: TOKEN_PREFIX,
      childPrefix: SESSION_CHILD_PREFIX,
      childKeyPx: child.absoluteExpiresAt - now,
      checkCount: ENDED_CHECK_COUNT,
    });
    return written === 1 ? child : null;
  }

  async findRenewableUserId(token: string, refreshKey?: string): Promise<string | null> {
    const stored = await this.read(hashRefreshToken(token));
    if (!stored) return null;
    if (!stored.superseded) return stored.userId;
    if (refreshKey === undefined || stored.successor?.refreshKeyHash !== hashRefreshToken(refreshKey)) return null;
    const successor = await this.read(stored.successor.tokenHash);
    return successor && !successor.superseded ? stored.userId : null;
  }

  async rotate(token: string, { refreshKey, onReuseDetected }: RotateOptions = {}): Promise<RefreshToken | null> {
    const now = Date.now();
    const next = newSuccessorToken({ token, refreshKey });
    const nextHash = hashRefreshToken(next.token);
    const reply = await ROTATE_SCRIPT.run(this.send, {
      tokenKey: this.tokenKey(hashRefreshToken(token)),
      nowMs: now,
      graceMs: this.reuseGraceMs,
      sessionPrefix: SESSION_PREFIX,
      idleTtlMs: this.idleTtlMs,
      nextTokenKey: this.tokenKey(nextHash),
      nextHash,
      userSessionsPrefix: USER_SESSIONS_PREFIX,
      tokenPrefix: TOKEN_PREFIX,
      refreshKeyHash: refreshKey === undefined ? '' : hashRefreshToken(refreshKey),
      nextSeed: next.seed ?? '',
      checkCount: ENDED_CHECK_COUNT,
      childPrefix: SESSION_CHILD_PREFIX,
    });
    const [status, raw, px] = (Array.isArray(reply) ? reply : []).map(String);
    if (status === 'missing') {
      const session = await this.findSessionOf(token);
      if (!session) return null;
      const { userId, sessionId, parentSessionId } = session;
      const isOrphan = parentSessionId !== undefined && !(await this.isSessionLive(parentSessionId));
      if ((await this.revokeSession(session)) && !isOrphan) onReuseDetected?.({ userId, sessionId });
      return null;
    }
    // 이미 폐기된 세션은 세션을 건드리지 않고, absolute 만료는 스크립트가 세션을 폐기했다.
    if (status === 'revoked' || status === 'expired' || !raw) return null;
    const stored = v.parse(storedTokenSchema, JSON.parse(raw));
    if (status === 'grace') throw new DomainError(DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED);
    // 유예가 지난 회전 토큰의 재제시 = 탈취 신호 → 스크립트가 세션 전체를 무효화했고, 여기선 알리기만 한다.
    if (status === 'reuse') {
      onReuseDetected?.({ userId: stored.userId, sessionId: stored.sessionId });
      return null;
    }
    const renewed = (renewedToken: string): RefreshToken => ({
      token: renewedToken,
      userId: stored.userId,
      sessionId: stored.sessionId,
      parentSessionId: stored.parentSessionId ?? null,
      expiresAt: now + Number(px),
      absoluteExpiresAt: stored.absoluteExpiresAt,
      sessionCreatedAt: stored.sessionCreatedAt ?? 0,
    });
    if (status === 'rotated') return renewed(next.token);
    if (status === 'repeated' && refreshKey !== undefined && stored.successor) {
      return renewed(deriveSuccessorToken({ token, refreshKey, seed: stored.successor.seed }));
    }
    throw new Error(`refresh rotate script returned an unexpected status: ${status}`);
  }

  async revoke(token: string): Promise<void> {
    const session = (await this.read(hashRefreshToken(token))) ?? (await this.findSessionOf(token));
    if (!session) return;
    await this.revokeSession({ userId: session.userId, sessionId: session.parentSessionId ?? session.sessionId });
  }

  async revokeAllForUser(userId: string): Promise<void> {
    for (const sessionId of await this.redis.smembers(this.userSessionsKey(userId))) {
      await this.revokeSession({ userId, sessionId });
    }
  }

  async revokeAll(): Promise<void> {
    // 세션 키를 먼저 지운다 — 라이브니스(EXISTS)와 회전 스크립트가 세션 키로 판정하므로 이 단계에서 모든 옛 세션이 끝난다.
    for (const prefix of [SESSION_PREFIX, TOKEN_PREFIX, USER_SESSIONS_PREFIX, SESSION_CHILD_PREFIX]) {
      await this.unlinkMatching(`${prefix}*`);
    }
  }

  async isSessionLive(sessionId: string): Promise<boolean> {
    // 세션 SET의 TTL은 마지막에 준 토큰과 같아, 폐기(del)되거나 그 토큰이 만료되면 사라진다 → EXISTS 한 번으로 판정.
    return this.redis.exists(this.sessionKey(sessionId));
  }

  async deleteExpired(): Promise<number> {
    // 네이티브 TTL이 idle 만료 키를 자동 evict하고, PX를 absolute로 캡하므로 청소 대상이 없다.
    return 0;
  }

  private async findSessionOf(token: string): Promise<StoredToken | null> {
    const sessionId = sessionIdOfToken(token);
    return sessionId === null ? null : this.findSession(sessionId);
  }

  private async findSession(sessionId: string): Promise<StoredToken | null> {
    for (const tokenHash of await this.redis.smembers(this.sessionKey(sessionId))) {
      const stored = await this.read(tokenHash);
      if (stored) return stored;
    }
    return null;
  }

  private async read(tokenHash: string): Promise<StoredToken | null> {
    const raw = await this.redis.get(this.tokenKey(tokenHash));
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

  private async revokeSession({ userId, sessionId }: Pick<StoredToken, 'userId' | 'sessionId'>): Promise<boolean> {
    const ended = await REVOKE_SESSION_SCRIPT.run(this.send, {
      sessKey: this.sessionKey(sessionId),
      userKey: this.userSessionsKey(userId),
      tokenPrefix: TOKEN_PREFIX,
      sessionId,
      sessionPrefix: SESSION_PREFIX,
      childPrefix: SESSION_CHILD_PREFIX,
    });
    return ended === 1;
  }
}
