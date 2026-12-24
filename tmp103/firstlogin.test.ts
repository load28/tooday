import { it } from 'bun:test';
import { RedisClient } from 'bun';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
it('첫 로그인', async () => {
  const redis = new RedisClient(process.env.REDIS_TEST_URL!);
  const store = new RedisRefreshTokenStore({ redis, idleTtlMs: 60_000, absoluteTtlMs: 120_000 } as never);
  for (const n of [100, 1000, 3000, 10000]) {
    const took: number[] = [], next: number[] = [], other: number[] = []; let left = 0;
    for (let i = 0; i < 10; i++) {
      await redis.send('FLUSHALL', []); const user = crypto.randomUUID();
      const ids = Array.from({ length: n }, () => crypto.randomUUID());
      for (let k = 0; k < n; k += 500) await redis.send('SADD', [`user-sessions:${user}`, ...ids.slice(k, k + 500)]);
      await redis.send('PEXPIRE', [`user-sessions:${user}`, '120000']); await store.issue(crypto.randomUUID());
      const t0 = performance.now(); const p = store.issue(user); const q = redis.send('PING', []).then(() => performance.now() - t0); await p; took.push(performance.now() - t0); other.push(await q);
      const t1 = performance.now(); await store.issue(user); next.push(performance.now() - t1); left = Number(await redis.send('SCARD', [`user-sessions:${user}`]));
    }
    const mid = (x: number[]) => x.sort((a, b) => a - b)[5]!.toFixed(2);
    console.log(`## 끝난 세션 ${n}개가 남은 사용자의 로그인 ${mid(took)}ms(그동안 다른 명령 ${mid(other)}ms), 그다음 로그인 ${mid(next)}ms, 목록 ${left}`);
  }
}, 60_000);
