import { expect, it } from 'bun:test';
import { InMemoryRefreshTokenStore } from '#bff/modules/auth/adapters/memory';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { InMemoryRefreshTokenStore as OldMemory } from '#bff/modules/auth/adapters/old-memory';
import { RedisRefreshTokenStore as OldRedis } from '#bff/modules/auth/adapters/old-redis';
import { SqlRefreshTokenStore as OldSql } from '#bff/modules/auth/adapters/old-sql';
import { testDatabase } from '#bff/platform/db/testing';
import { testRedis } from '#bff/platform/redis/testing';

const TTL = { idleTtlMs: 600_000, absoluteTtlMs: 1_200_000 };
const KEYS = [undefined, 'a'.repeat(43), 'b'.repeat(43)];
function rng(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * n);
  };
}
interface Rec { superseded: boolean; key?: string; next?: number }

async function run(seed: number, grace: number, mode: 'mixed' | 'stranger', users: string, db: any, redis: any) {
  const o = { ...TTL, reuseGraceMs: grace };
  const fresh: any[] = [new InMemoryRefreshTokenStore(o), new SqlRefreshTokenStore({ db, ...o }), new RedisRefreshTokenStore({ redis, ...o })];
  const old: any[] = [new OldMemory(o), new OldSql({ db, ...o }), new OldRedis({ redis, ...o })];
  const stores = mode === 'stranger' ? [...fresh, ...old] : fresh;
  const names: string[][] = await Promise.all(stores.map(async (s) => [(await s.issue(users)).token]));
  const recs: Rec[] = [{ superseded: false }];
  let dead = false;
  const r = rng(seed);
  let retries = 0, reuses = 0, unique = 0;
  for (let step = 0; step < 14; step += 1) {
    const i = r(recs.length);
    const rec = recs[i] as Rec;
    const key = mode === 'stranger' ? (r(3) ? `${'s'.repeat(43)}${unique++}` : undefined) : KEYS[r(3)];
    const op = r(12);
    if (op === 0) {
      for (const [n, s] of stores.entries()) await s.revoke(names[n]?.[i]);
      dead = true;
      continue;
    }
    const retry = !dead && rec.superseded && key !== undefined && rec.key === key && !(recs[rec.next as number] as Rec).superseded;
    const live = !dead && !rec.superseded;
    const expectReuse = !dead && rec.superseded && !retry && grace === 0;
    const results: string[] = [];
    let expected: string;
    if (retry) expected = `T${rec.next}`;
    else if (live) expected = `T${recs.length}`;
    else expected = expectReuse ? 'reuse' : 'null';
    for (const [n, s] of stores.entries()) {
      const isOld = n >= 3;
      const found = isOld ? await s.findUnrotatedUserId(names[n]?.[i]) : await s.findRenewableUserId(names[n]?.[i], key);
      expect([n, found !== null]).toEqual([n, live || retry]);
      let reused = false;
      const hook = { onReuseDetected: () => { reused = true; } };
      const out = await s.rotate(names[n]?.[i], isOld ? hook : { ...hook, refreshKey: key });
      if (!out) { results.push(reused ? 'reuse' : 'null'); continue; }
      const at = (names[n] as string[]).indexOf(out.token);
      if (at < 0) (names[n] as string[]).push(out.token);
      results.push(`T${at < 0 ? (names[n] as string[]).length - 1 : at}`);
    }
    expect({ seed, step, results }).toEqual({ seed, step, results: stores.map(() => expected) });
    if (live) { rec.superseded = true; rec.key = key; rec.next = recs.length; recs.push({ superseded: false }); }
    if (retry) retries += 1;
    if (expectReuse) { dead = true; reuses += 1; }
  }
  return { retries, reuses };
}

for (const mode of ['mixed', 'stranger'] as const) for (const grace of [0, 3_600_000]) {
  it(`model ${mode} grace=${grace}`, async () => {
    const db = await testDatabase();
    const redis = await testRedis();
    const { id } = await new SqlUserStore(db).create({ email: 'm@tooday.app', password: 'password123', name: 'm', requestId: 'r' });
    const total = { retries: 0, reuses: 0 };
    for (let seed = 1; seed <= 400; seed += 1) {
      const got = await run(seed * 7919, grace, mode, id, db, redis);
      total.retries += got.retries; total.reuses += got.reuses;
    }
    console.log('MODEL', mode, grace, total);
  }, 300_000);
}

for (const n of [1, 2]) {
  it(`race revoke vs retry store ${n}`, async () => {
    const db = await testDatabase();
    const redis = await testRedis();
    const { id } = await new SqlUserStore(db).create({ email: 'm@tooday.app', password: 'password123', name: 'm', requestId: 'r' });
    const s: any = n === 1 ? new SqlRefreshTokenStore({ db, ...TTL, reuseGraceMs: 20_000 }) : new RedisRefreshTokenStore({ redis, ...TTL, reuseGraceMs: 20_000 });
    const K = 'k'.repeat(43), K2 = 'z'.repeat(43);
    let given = 0, alive = 0, forked = 0;
    for (let i = 0; i < 200; i += 1) {
      const t0 = await s.issue(id);
      const t1 = await s.rotate(t0.token, { refreshKey: K });
      const [a, b] = await Promise.all([s.rotate(t0.token, { refreshKey: K }), s.rotate(t0.token, { refreshKey: K }), s.revokeAllForUser(id)]);
      if (a || b) given += 1;
      if (await s.isSessionLive(t0.sessionId)) alive += 1;
      if (await s.rotate(t1.token)) alive += 1;
      const u0 = await s.issue(id);
      const both = await Promise.all([s.rotate(u0.token, { refreshKey: K }), s.rotate(u0.token, { refreshKey: K2 }), s.rotate(u0.token, { refreshKey: K }), s.rotate(u0.token)]);
      const tokens = new Set(both.filter(Boolean).map((t: any) => t.token));
      if (tokens.size !== 1) forked += 1;
    }
    console.log('RACE', n, { given, alive, forked });
    expect([alive, forked]).toEqual([0, 0]);
  }, 120_000);
}
