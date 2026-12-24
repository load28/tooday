// @ts-nocheck
import { it, jest, spyOn } from 'bun:test';
import { FakeSubscriber } from './fake-subscriber';
import { RedisSyncBroker as OldRedis } from './platform/old-redis-sync-broker';
import { InMemorySyncBroker as OldMemory } from './platform/old-sync-broker';
import { RedisSyncBroker as NewRedis } from './platform/redis-sync-broker';
import { InMemorySyncBroker as NewMemory } from './platform/sync-broker';
function rng(a) { return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const settle = async (n = 300) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const FLOW = process.env.MICRO === '1';
const seenKinds = {}; let listenerWarns = 0; let throwsSeen = 0;
class Sub extends FakeSubscriber {
  all = []; syncThrow = false;
  subscribe(channel, listener) { const p = super.subscribe(channel, (m, c) => listener(m, c)); this.all.push(listener); return p; }
  unsubscribe(...a) { if (this.syncThrow) { this.events.push('unsubscribe!'); throw new Error('not in subscriber mode'); } this.all = []; return super.unsubscribe(...a); }
}
async function redisRun(Broker, seed) {
  const r = rng(seed), random = rng(seed ^ 0x5bd1e995); spyOn(Math, 'random').mockImplementation(() => random());
  const log = []; let now = 0; const put = (...x) => log.push([now, ...x]);
  const sub = new Sub(); const push = sub.events.push.bind(sub.events); sub.events.push = (e) => { put('명령', e); return push(e); };
  if (r() < 0.3) sub.connected = false; if (r() < 0.15) sub.connectResponds = false; if (r() < 0.2) sub.subscribeResponds = false; if (r() < 0.2) sub.failNext = 1 + Math.floor(r() * 2);
  let publishFails = false;
  const broker = new Broker({ publisher: { publish: async (c, m) => { put('발행', c, m); if (publishFails) throw new Error('down'); return 1; } }, subscriber: sub, logger: { info: (e, f) => put('info', e, f), warn: (e, f) => (e === 'sync_broker_listener_failed' ? (listenerWarns++, undefined) : put('warn', e, f)) }, instanceId: 'me', resubscribeCheckIntervalMs: 5000 });
  const elapse = async (ms) => { await settle(); for (let left = ms; left > 0; left -= 100) { now += 100; jest.advanceTimersByTime(100); await settle(); } };
  const offs = []; let id = 0;
  const listen = () => { const n = id++, u = `u${Math.floor(r() * 3)}`, kind = r(); let off; off = broker.subscribe(u, () => { put('신호', u, n); if (kind < 0.12) { throwsSeen++; throw new Error('x'); } if (kind < 0.2) off?.(); if (kind > 0.95) offs[Math.floor(kind * 1000) % offs.length]?.(); }); offs.push(off); };
  const watch = () => { const n = id++, bad = r() < 0.15; offs.push(broker.onSessionsRevoked((u) => { put('폐기', u, n); if (bad) { throwsSeen++; throw new Error('x'); } })); };
  listen(); watch();
  void broker.start().then(() => put('기동 끝'), (e) => put('기동 오류', String(e)));
  let closed = false; const steps = 10 + Math.floor(r() * 30);
  const msg = () => { const x = r(); const u = `u${Math.floor(r() * 3)}`; return x < 0.1 ? 'garbage' : JSON.stringify({ v: 1, type: x < 0.7 ? 'change' : 'revoked', userId: u, origin: x > 0.9 ? 'me' : 'other' }); };
  const ops = {
    시간: () => elapse([100, 400, 1000, 2500, 5000, 5100, 12000][Math.floor(r() * 7)]),
    듣기: listen, 폐기듣기: watch,
    해제: () => offs[Math.floor(r() * offs.length)](),
    알림: () => broker.notify(`u${Math.floor(r() * 3)}`), 폐기알림: () => broker.publishSessionsRevoked(`u${Math.floor(r() * 3)}`),
    메시지: () => { const m = msg(); if (sub.connected) for (const l of [...sub.all]) l(m, 'sync'); },
    끊김: () => sub.dropBySubscribeModeError(), 닫힘뒤다시: () => { sub.connected = true; sub.reconnect(); }, 다시붙음: () => { if (sub.connected) sub.reconnect(); },
    PING멈춤: () => { sub.pingResponds = false; }, PING답: () => sub.allowPing(), BUSY: () => { sub.pingError = sub.pingError ? null : new Error('BUSY'); },
    연결멈춤: () => { sub.connectResponds = false; }, 연결됨: () => sub.allowConnect(),
    구독멈춤: () => { sub.subscribeResponds = false; }, 구독답: () => sub.allowSubscribe(), 구독실패: () => { sub.failNext = 1 + Math.floor(r() * 3); },
    해제멈춤: () => { sub.unsubscribeResponds = false; }, 해제답: () => sub.allowUnsubscribe(), 해제던짐: () => { sub.syncThrow = !sub.syncThrow; },
    발행실패: () => { publishFails = !publishFails; },
    닫기: () => { if (!closed && r() < 0.15) { closed = true; void broker.close().then(() => put('닫기 끝'), (e) => put('닫기 오류', String(e))); } },
  };
  const names = Object.keys(ops);
  for (let i = 0; i < steps; i++) { const name = r() < 0.3 ? '시간' : names[Math.floor(r() * names.length)]; seenKinds[name] = (seenKinds[name] ?? 0) + 1; await ops[name](); await settle(FLOW ? Math.floor(r() * 8) : 300); put('상태', broker.isSubscribed, sub.connected); }
  sub.allowPing(); sub.allowConnect(); sub.allowSubscribe(); sub.allowUnsubscribe(); sub.pingError = null; await elapse(16000); put('끝', broker.isSubscribed);
  if (!closed) { void broker.close().then(() => put('닫기 끝')); await elapse(6000); }
  return log;
}
function memoryRun(Broker, seed, odd, cross = false) {
  const r = rng(seed); const log = []; const broker = new Broker({ logger: { warn() {} } }); const offs = []; let id = 0;
  for (let i = 0; i < 40; i++) { const x = r(), u = `u${Math.floor(r() * 3)}`;
    try {
      if (x < 0.3) { const n = id++, k = r(); let off = broker.subscribe(u, () => { log.push(['신호', u, n]); if (odd && k < 0.1) throw new Error('x'); if (k > 0.9) { off(); off = () => {}; } if (cross && k > 0.2 && k < 0.3) offs[Math.floor(k * 1000) % offs.length]?.(); if (cross && k > 0.3 && k < 0.4 && id < 500) { const m = id++; broker.subscribe(u, () => log.push(['신호', u, m])); } }); let used = false; offs.push(() => { if (used && !odd) return; used = true; off(); }); }
      else if (x < 0.4) { const n = id++; offs.push(broker.onSessionsRevoked((v) => log.push(['폐기', v, n]))); }
      else if (x < 0.6) offs[Math.floor(r() * offs.length)]?.();
      else if (x < 0.9) broker.notify(u); else broker.publishSessionsRevoked(u);
    } catch (e) { log.push(['던짐', String(e)]); }
  } return JSON.stringify(log);
}
it('옛·새 브로커', async () => {
  jest.useFakeTimers(); let n = 0, bad = 0, lines = 0, resub = 0, unsub = 0, dup = 0; const ex = []; const cap = Number(process.env.N ?? 3000); const from = Number(process.env.FROM ?? 0); const Next = process.env.CONTROL === '1' ? OldRedis : NewRedis;
  for (let seed = from; seed < from + cap; seed++) {
    const a = await redisRun(OldRedis, seed); jest.clearAllTimers(); const b = await redisRun(Next, seed); jest.clearAllTimers(); n++; lines += a.length;
    if (a.some((x) => x[2] === 'sync_broker_resubscribed')) resub++; if (a.some((x) => x[2] === 'sync_broker_subscribe_failed')) unsub++;
    if (JSON.stringify(a) !== JSON.stringify(b)) { bad++; const at = a.findIndex((x, i) => JSON.stringify(x) !== JSON.stringify(b[i])); if (ex.length < 6) ex.push(`${seed}@${at}: ${JSON.stringify(a.slice(Math.max(0, at - 6), at + 4))} | ${JSON.stringify(b.slice(at, at + 4))}`); const S = (l) => l.map((x) => JSON.stringify(x)).sort().join(); if (S(a) === S(b)) dup++; }
  }
  let mem = 0, memOdd = 0, memCross = 0; for (let s = 0; s < 20000; s++) { if (memoryRun(OldMemory, s, false) !== memoryRun(NewMemory, s, false)) mem++; if (memoryRun(OldMemory, s, true) !== memoryRun(NewMemory, s, true)) memOdd++; if (memoryRun(OldMemory, s, false, true) !== memoryRun(NewMemory, s, false, true)) memCross++; }
  console.log(`## control=${process.env.CONTROL ?? 0} micro=${FLOW} 순서 ${n}, 적은 줄 ${lines}, 다시 구독한 순서 ${resub}, 구독 실패가 있던 순서 ${unsub}, 다름 ${bad} (줄은 같고 차례만 ${dup}); 인메모리 20000개 다름 ${mem}, 던지거나 두 번 해제하는 순서 다름 ${memOdd}, 신호 중에 남을 떼거나 새로 듣는 순서 다름 ${memCross}; 던진 횟수 ${throwsSeen}, 새 경고 ${listenerWarns}`); console.log(`## ${JSON.stringify(seenKinds)}`); for (const e of ex) console.log(`## ${e.slice(0, 700)}`);
}, 1_700_000);
