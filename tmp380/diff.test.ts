import { afterEach, expect, it, setSystemTime, spyOn } from 'bun:test';
import type { RedisClient } from 'bun';
import { RedisRefreshTokenStore as NewTokens } from '#bff/modules/auth/adapters/redis';
import { RedisRefreshTokenStore as OldTokens } from '#bff/modules/auth/adapters/redis-old';
import { RedisSessionCutoffCache as NewCutoff } from '#bff/modules/auth/session-cutoff-cache/redis-cache';
import { RedisSessionCutoffCache as OldCutoff } from '#bff/modules/auth/session-cutoff-cache/redis-cache-old';
import { RedisRateLimiter as NewLimiter } from '#bff/platform/rate-limit/redis';
import { RedisRateLimiter as OldLimiter } from '#bff/platform/rate-limit/redis-old';
import { testRedis } from '#bff/platform/redis/testing';
import { RedisSseSlotStore as NewSlots } from '#bff/platform/sse-slots';
import { RedisSseSlotStore as OldSlots } from '#bff/platform/sse-slots-old';

function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const START = 1_900_000_000_000;
const seen: Record<string, number> = {};
const wrongOrder = process.env.TMP380_BREAK === '1';

async function run(seed: number, pods: 'old' | 'new' | 'mixed') {
  const redis = await testRedis();
  const wire: string[] = [];
  const results: string[] = [];
  const statuses: string[] = [];
  const traced = {
    send: async (command: string, args: string[]) => {
      const script = command === 'EVALSHA' || command === 'EVAL';
      let sent = args;
      if (wrongOrder && script && pods !== 'old' && args.length > 8) sent = [...args.slice(0, -2), args.at(-1)!, args.at(-2)!];
      if (command !== 'EVALSHA') wire.push(JSON.stringify([script ? 'SCRIPT' : command, script ? sent.slice(1) : sent]));
      try {
        const reply = await redis.send(command, sent);
        if (command === 'EVALSHA') wire.push(JSON.stringify(['SCRIPT', sent.slice(1)]));
        if (script && Array.isArray(reply) && typeof reply[0] === 'string') statuses.push(reply[0]);
        return reply;
      } catch (error) {
        if (command === 'EVALSHA' && String(error).includes('NOSCRIPT')) throw error;
        throw error;
      }
    },
    get: (key: string) => redis.get(key),
    exists: (key: string) => redis.exists(key),
    smembers: async (key: string) => (await redis.smembers(key)).sort(),
  } as unknown as RedisClient;
  const options = { redis: traced, idleTtlMs: 400_000, absoluteTtlMs: 1_000_000, reuseGraceMs: 10_000 };
  const old = { tokens: new OldTokens(options), cutoff: new OldCutoff(traced, 60_000), limiter: new OldLimiter(traced), slots: new OldSlots(traced) };
  const fresh = { tokens: new NewTokens(options), cutoff: new NewCutoff(traced, 60_000), limiter: new NewLimiter(traced), slots: new NewSlots(traced) };
  const random = prng(seed);
  const podRandom = prng(seed ^ 0x5555);
  const secret = prng(seed ^ 0xaaaa);
  const spy = spyOn(crypto, 'getRandomValues').mockImplementation(((buffer: Uint8Array) => {
    for (let i = 0; i < buffer.length; i++) buffer[i] = Math.floor(secret() * 256);
    return buffer;
  }) as never);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  let now = START;
  setSystemTime(new Date(now));
  const tokens: string[] = [];
  const users = ['u1', 'u2'];
  const usedPods = new Set<string>();
  try {
    for (let step = 0; step < 150; step++) {
      const useOld = pods === 'old' || (pods === 'mixed' && podRandom() < 0.5);
      usedPods.add(useOld ? 'old' : 'new');
      const pod = useOld ? old : fresh;
      const r = random();
      let out: unknown;
      if (r < 0.14 || tokens.length === 0) {
        const issued = await pod.tokens.issue(pick(users));
        tokens.push(issued.token);
        out = issued;
      } else if (r < 0.55) {
        const token = random() < 0.7 ? (tokens.at(-1 - Math.floor(random() * Math.min(4, tokens.length))) as string) : pick(tokens);
        const refreshKey = pick([undefined, 'a', 'a', 'b']);
        const reused: unknown[] = [];
        try {
          const next = await pod.tokens.rotate(token, { refreshKey, onReuseDetected: (session) => reused.push(session) });
          if (next && !tokens.includes(next.token)) tokens.push(next.token);
          out = [next && { ...next, expiresAt: Math.round((next.expiresAt - now) / 20_000) }, reused];
        } catch (error) {
          out = String(error);
        }
      } else if (r < 0.58) out = await pod.tokens.revoke(pick(tokens));
      else if (r < 0.59) out = await pod.tokens.revokeAllForUser(pick(users));
      else if (r < 0.63) out = await pod.tokens.findRenewableUserId(pick(tokens), pick([undefined, 'a']));
      else if (r < 0.73) {
        now += pick([1_000, 6_000, 20_000, 300_000]);
        setSystemTime(new Date(now));
      } else if (r < 0.78) out = await pod.cutoff.set(pick(users), pick([{ exists: true, validAfterSeconds: Math.floor(random() * 50) }, { exists: true, validAfterSeconds: 25 }]));
      else if (r < 0.785) out = await pod.cutoff.set(pick(users), { exists: false, validAfterSeconds: null });
      else if (r < 0.8) out = await pod.cutoff.fill(pick(users), { exists: true, validAfterSeconds: null });
      else if (r < 0.83) out = await pod.cutoff.get(pick(users));
      else if (r < 0.88) out = await pod.slots.acquire(pick(users), `lease${Math.floor(random() * 6)}`, 3);
      else if (r < 0.9) out = await pod.slots.renew(pick(users), `lease${Math.floor(random() * 6)}`);
      else if (r < 0.92) out = await pod.slots.release(pick(users), `lease${Math.floor(random() * 6)}`);
      else out = (await pod.limiter.hit(pick(users), 4, 60_000)).allowed;
      results.push(`${step} ${JSON.stringify(out)}`);
    }
  } finally {
    spy.mockRestore();
    setSystemTime();
  }
  const state: Record<string, unknown> = {};
  for (const key of ((await redis.send('KEYS', ['*'])) as string[]).sort()) {
    const type = await redis.send('TYPE', [key]);
    const ttl = Math.round(Number(await redis.send('PTTL', [key])) / 20_000);
    if (type === 'string') {
      const raw = (await redis.get(key)) as string;
      state[key] = [ttl, raw.startsWith('{') ? Object.entries(JSON.parse(raw)).sort().map((e) => JSON.stringify(e)) : raw];
    } else if (type === 'set') state[key] = [ttl, (await redis.smembers(key)).sort()];
    else state[key] = [ttl, await redis.send('ZRANGE', [key, '0', '-1'])].map((x) => (Array.isArray(x) ? [...x].sort() : x));
  }
  if (pods === 'old') for (const s of statuses) seen[s] = (seen[s] ?? 0) + 1;
  return { wire: wire.filter((w, i) => w !== wire[i - 1]), results, statuses, state, usedPods: usedPods.size };
}
afterEach(() => setSystemTime());

it('옛 코드, 새 코드, 섞은 것의 명령·답·저장이 같다', async () => {
  let commands = 0;
  let keys = 0;
  let mixed = 0;
  let different = 0;
  const N = 200;
  for (let seed = 1; seed <= N; seed++) {
    const a = await run(seed, 'old');
    commands += a.wire.length;
    keys += Object.keys(a.state).length;
    for (const pods of ['new', 'mixed'] as const) {
      const b = await run(seed, pods);
      if (pods === 'mixed') mixed += b.usedPods === 2 ? 1 : 0;
      if (wrongOrder) different += Bun.deepEquals({ ...a, usedPods: 0 }, { ...b, usedPods: 0 }) ? 0 : 1;
      else expect({ seed, pods, ...b, usedPods: 0 }).toEqual({ seed, pods, ...a, usedPods: 0 });
    }
  }
  console.log(`## DIFF 묶음 ${N} 명령 ${commands} 키 ${keys} 섞임 ${mixed} 다름 ${different} 상태 ${JSON.stringify(seen)}`);
}, 600_000);
