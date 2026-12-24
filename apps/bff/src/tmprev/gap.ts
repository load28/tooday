// @ts-nocheck
import { RedisSyncBroker as Old } from '../platform/old-redis-sync-broker';
import { RedisSyncBroker as New } from '../platform/redis-sync-broker';
const quiet = { info() {}, warn() {} };
function client(frozenPing) { const c = { connected: true, onconnect: null, n: 0, pend: [], subscribe() { c.n++; return new Promise((_, no) => c.pend.push(no)); }, unsubscribe() { throw new Error('not in subscriber mode'); }, ping() { return frozenPing ? new Promise((_, no) => c.pend.push(no)) : Promise.resolve('PONG'); }, connect() { if (c.connected) return Promise.resolve(); return Promise.resolve().then(() => { c.connected = true; c.onconnect?.(); }); }, close() { c.connected = false; for (const no of c.pend.splice(0)) no(new Error('Connection closed')); } }; return c; }
const wrap = (c) => { const u = c.unsubscribe; c.unsubscribe = async () => u(); return c; };
for (const frozen of [false, true]) {
  const sets = { 옛: () => [Old, client(frozen)], 새: () => [New, client(frozen)], '새+묶음': () => [New, wrap(client(frozen))] };
  const all = Object.entries(sets).map(([k, mk]) => [k, Array.from({ length: 10 }, () => { const [B, c] = mk(); const b = new B({ publisher: { publish: async () => 1 }, subscriber: c, logger: quiet }); void b.start(); return [b, c]; })]);
  await Bun.sleep(40_500); for (const [k, l] of all) console.log(`## PING도 답 없음=${frozen} ${k}: 40초 SUBSCRIBE`, l.map(([, c]) => c.n).join(' ')); for (const [, l] of all) for (const [b] of l) void b.close();
}
process.exit(0);
