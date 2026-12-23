import { expect, it, setSystemTime } from 'bun:test';
import { InMemoryRefreshTokenStore, InMemoryUserStore } from '#bff/modules/auth/adapters/memory';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { endUserSessions } from '#bff/modules/auth/end-user-sessions';
import type { RefreshTokenStore, UserStore } from '#bff/modules/auth/ports';
import { renewSession } from '#bff/modules/auth/renew-session';
import { isIssuedBeforeCutoff } from '#bff/modules/auth/session-cutoff';
import { testDatabase } from '#bff/platform/db/testing';
import { testRedis } from '#bff/platform/redis/testing';

const TTL = { idleTtlMs: 600_000, absoluteTtlMs: 1_200_000 };
const hasher = { hash: async (p: string) => `plain:${p}`, verify: async (p: string, h: string) => h === `plain:${p}` };
type Stores = { users: UserStore; store: RefreshTokenStore };
const MAKE: Record<string, (g: number) => Promise<Stores>> = {
  memory: async (g) => ({ users: new InMemoryUserStore(hasher), store: new InMemoryRefreshTokenStore({ ...TTL, reuseGraceMs: g }) }),
  redis: async (g) => ({
    users: new InMemoryUserStore(hasher),
    store: new RedisRefreshTokenStore({ redis: await testRedis(), ...TTL, reuseGraceMs: g }),
  }),
  sql: async (g) => {
    const db = await testDatabase();
    return { users: new SqlUserStore(db, hasher), store: new SqlRefreshTokenStore({ db, ...TTL, reuseGraceMs: g }) };
  },
};
type Deps = Parameters<typeof renewSession>[0];
const oldRenew = async ({ users, refreshTokens, presented, onReuseDetected }: Deps) => {
  const rotated = await refreshTokens.rotate(presented, { onReuseDetected });
  if (!rotated) return null;
  const cutoff = await users.getSessionCutoff(rotated.userId);
  if (!cutoff.exists || isIssuedBeforeCutoff(Math.floor(rotated.sessionCreatedAt / 1000), cutoff.validAfterSeconds)) {
    await refreshTokens.revoke(rotated.token);
    return null;
  }
  return rotated;
};
type Ctx = Stores & { userId: string; token: string };
const verified = async ({ users, userId }: Ctx) => {
  const v = await users.verifyPasswordById({ userId, password: 'pw-pw-pw-1' });
  if (!v) throw new Error('verify');
  return v;
};
const OPS: Record<string, (c: Ctx) => Promise<unknown>> = {
  none: async () => {},
  logout: (c) => c.store.revoke(c.token),
  revokeAll: (c) => c.store.revokeAll(),
  logoutAll: (c) =>
    endUserSessions({ users: c.users, refreshTokens: c.store, userId: c.userId, event: 'auth_logout_all', requestId: null }),
  pwChange: async (c) => {
    await c.users.replacePassword({ verified: await verified(c), newPassword: 'x2', requestId: null });
    await c.store.revokeAllForUser(c.userId);
  },
  pwChange_revokeFails: async (c) => c.users.replacePassword({ verified: await verified(c), newPassword: 'x2', requestId: null }),
  deleteAccount: async (c) => {
    const v = await verified(c);
    await endUserSessions({ users: c.users, refreshTokens: c.store, userId: c.userId, event: 'auth_account_delete_started', requestId: null });
    await c.users.deleteAccount({ verified: v, requestId: null });
  },
  sameToken: (c) => c.store.rotate(c.token),
  dbDown: async () => {
    throw new Error('db');
  },
};
const POINTS = ['read:before', 'read:after', 'rotate:before', 'rotate:after'];

async function scenario(make: () => Promise<Stores>, renew: typeof oldRenew, op: string, point: string, pre?: string) {
  const { users, store } = await make();
  const user = await users.create({ email: 'a@a.app', password: 'pw-pw-pw-1', name: 'a', requestId: null });
  const session = await store.issue(user.id);
  const ctx: Ctx = { users, store, userId: user.id, token: session.token };
  const base = Date.now();
  if (pre === 'superseded') await store.rotate(session.token);
  setSystemTime(new Date(base + 5_000));
  try {
    let fired = false;
    const at = async (p: string) => {
      if (p !== point || fired) return;
      fired = true;
      await OPS[op]?.(ctx);
    };
    let reads = 0;
    const reused: unknown[] = [];
    const result = await renew({
      users: {
        getSessionCutoff: async (id) => {
          reads++;
          await at('read:before');
          const c = await users.getSessionCutoff(id);
          await at('read:after');
          return c;
        },
      },
      refreshTokens: {
        findUnrotatedUserId: (t) => store.findUnrotatedUserId(t),
        rotate: async (t, h) => {
          await at('rotate:before');
          const r = await store.rotate(t, h);
          await at('rotate:after');
          return r;
        },
        revoke: (t) => store.revoke(t),
      },
      presented: pre === 'unknown' ? 'unknown' : session.token,
      onReuseDetected: (s) => reused.push(s),
    }).catch((e: Error) => `throw:${e.message}`);
    const live = await store.isSessionLive(session.sessionId);
    const cutoff = await users.getSessionCutoff(user.id);
    const accessOk =
      typeof result === 'object' && result !== null && live && cutoff.exists && !isIssuedBeforeCutoff(Math.floor(Date.now() / 1000), cutoff.validAfterSeconds);
    const nextToken = typeof result === 'object' && result ? result.token : session.token;
    const next = await oldRenew({ users, refreshTokens: store, presented: nextToken }).catch(() => 'throw');
    const kind = typeof result === 'string' ? result : result ? 'pair' : 'refused';
    return `${kind} live=${live} access=${accessOk} next=${next === 'throw' ? next : next ? 'pair' : 'refused'} reuse=${reused.length} reads=${reads}${fired || op === 'none' ? '' : ' (not reached)'}`;
  } finally {
    setSystemTime();
  }
}

for (const [name, make] of Object.entries(MAKE)) {
  it(
    `probe ${name}`,
    async () => {
      for (const grace of [0, 20_000]) {
        for (const op of Object.keys(OPS)) {
          for (const point of op === 'none' ? ['-'] : POINTS) {
            const o = await scenario(() => make(grace), oldRenew, op, point);
            const n = await scenario(() => make(grace), renewSession, op, point);
            console.log(`PROBE|${name}|${grace}|${op}|${point}|${o === n ? 'SAME' : 'DIFF'}|${o}|${n}`);
          }
        }
        for (const pre of ['superseded', 'unknown']) {
          for (const op of ['none', 'dbDown']) {
            const o = await scenario(() => make(grace), oldRenew, op, 'read:before', pre);
            const n = await scenario(() => make(grace), renewSession, op, 'read:before', pre);
            console.log(`PROBE|${name}|${grace}|${pre}+${op}|-|${o === n ? 'SAME' : 'DIFF'}|${o}|${n}`);
          }
        }
      }
    },
    60_000,
  );
  it(
    `stress ${name}`,
    async () => {
      const { users, store } = await make(20_000);
      const user = await users.create({ email: 'a@a.app', password: 'pw-pw-pw-1', name: 'a', requestId: null });
      let revived = 0;
      let double = 0;
      let none = 0;
      let raced = 0;
      for (let i = 0; i < 300; i++) {
        const s = await store.issue(user.id);
        const deps = { users, refreshTokens: store, presented: s.token };
        const delay = () => (i % 3 === 0 ? Bun.sleep(0) : Promise.resolve());
        const [r] = await Promise.all([renewSession(deps), delay().then(() => store.revokeAllForUser(user.id))]);
        if (r) raced++;
        if ((await store.isSessionLive(s.sessionId)) || (r && (await store.rotate(r.token)))) revived++;
        const t = await store.issue(user.id);
        const two = await Promise.all([1, 2, 3].map(() => renewSession({ users, refreshTokens: store, presented: t.token })));
        const ok = two.filter(Boolean).length;
        if (ok > 1) double++;
        if (ok === 0) none++;
        await store.revokeAllForUser(user.id);
      }
      console.log(`STRESS|${name}|revived=${revived}|double=${double}|none=${none}|pairIssuedWhileRevoking=${raced}`);
      expect([revived, double, none]).toEqual([0, 0, 0]);
    },
    60_000,
  );
}
