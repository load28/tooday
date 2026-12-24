// @ts-nocheck
import { RedisClient } from 'bun';
import { RedisSyncBroker as Old } from '../platform/old-redis-sync-broker';
import { RedisSyncBroker as New } from '../platform/redis-sync-broker';
const url = process.env.REDIS_TEST_URL; const admin = new RedisClient(url);
const ROUNDS = Number(process.env.ROUNDS ?? 60); let id = 0;
async function pair(A, B, label) {
  const channel = `mix-${crypto.randomUUID()}`; const logs = { a: [], b: [] };
  const mk = async (Broker, k) => { const sub = new RedisClient(url, { maxRetries: 4294967295 }); const pub = new RedisClient(url); await sub.connect(); const cid = await sub.send('CLIENT', ['ID']); const b = new Broker({ publisher: pub, subscriber: sub, logger: { info: (e) => logs[k].push(e), warn: (e) => logs[k].push(e) }, channel, resubscribeCheckIntervalMs: 200, resubscribeSignalSpreadMs: 20 }); await b.start(); await Bun.sleep(40); return { b, sub, pub, name: k, cid }; };
  const a = await mk(A, 'a'), b = await mk(B, 'b'); const res = { sent: 0, once: 0, zero: 0, twice: 0, left: 0, catchup: 0, noCatchup: 0, dupCatchup: 0 };
  const until = async (f, ms = 5000) => { const e = Date.now() + ms; while (Date.now() < e) { if (await f()) return true; await Bun.sleep(3); } return false; };
  for (let i = 0; i < ROUNDS; i++) {
    const [from, to] = i % 2 ? [a, b] : [b, a]; const u = `u${++id}`;
    if (i % 5 === 4) {
      let n = 0; const off = to.b.subscribe(u, () => { n++; }); let l = 0; const gone = to.b.subscribe(u, () => { l++; });
      const before = logs[to.name].filter((e) => e === 'sync_broker_resubscribed').length;
      const list = String(await admin.send('CLIENT', ['LIST', 'TYPE', 'pubsub'])).split('\n').filter(Boolean).map((x) => x.match(/^id=(\d+)/)[1]);
      for (const c of list) await admin.send('CLIENT', ['KILL', 'ID', c]).catch(() => {});
      await until(() => logs[to.name].filter((e) => e === 'sync_broker_resubscribed').length > before); gone();
      await until(() => a.b.isSubscribed && b.b.isSubscribed); await Bun.sleep(80); if (n === 1) res.catchup++; else if (n === 0) res.noCatchup++; else res.dupCatchup++; off(); continue;
    }
    let n = 0, l = 0, r = 0; const off = to.b.subscribe(u, () => { n++; }); const leave = to.b.subscribe(u, () => { l++; }); leave(); const off2 = to.b.subscribe(u, () => { n += 100; }); leave();
    const w = to.b.onSessionsRevoked((x) => { if (x === u) r++; });
    if (i % 3) from.b.notify(u); else from.b.publishSessionsRevoked(u); res.sent++;
    await until(() => (i % 3 ? n >= 101 : r >= 1), 1000); await Bun.sleep(8);
    const ok = i % 3 ? n === 101 : r === 1; if (ok) res.once++; else if ((i % 3 ? n : r) === 0) res.zero++; else res.twice++; res.left += l; off(); off2(); w();
  }
  await a.b.close(); await b.b.close(); a.pub.close(); b.pub.close();
  await Bun.sleep(100); const left = Number((await admin.send('PUBSUB', ['NUMSUB', channel]))[channel] ?? (await admin.send('PUBSUB', ['NUMSUB', channel]))[1] ?? 0);
  console.log(`## ${label}`, JSON.stringify(res), '남은 구독', left, '로그', JSON.stringify([...logs.a, ...logs.b].reduce((m, e) => ({ ...m, [e]: (m[e] ?? 0) + 1 }), {})));
}
await pair(Old, New, '옛↔새'); await pair(New, New, '새↔새'); await pair(Old, Old, '옛↔옛'); process.exit(0);
