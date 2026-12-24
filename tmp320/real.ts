// @ts-nocheck
import { RedisClient } from 'bun';
import { RedisSyncBroker as Old } from './platform/old-redis-sync-broker';
import { RedisSyncBroker as New } from './platform/redis-sync-broker';
const target = new URL(process.env.REDIS_TEST_URL);
const admin = new RedisClient(target.toString());
const REPEAT = Number(process.env.REPEAT ?? 5);
function proxy(note) {
  let mode = 'pass'; const conns = new Set(); let n = 0;
  const server = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: {
    async open(c) {
      const k = { id: ++n, up: null, pending: [], frozen: false, held: null, c, text: '' }; c.data = k; conns.add(k);
      if (mode === 'down') { c.end(); return; }
      note(['연결']);
      k.up = await Bun.connect({ hostname: target.hostname, port: Number(target.port || 6379), socket: { data(_s, d) { if (!k.frozen) c.write(d); }, close() { c.end(); }, error() {} } });
      for (const d of k.pending.splice(0)) k.up.write(d);
    },
    data(c, d) {
      const k = c.data; const s = Buffer.from(d).toString('latin1');
      for (const m of s.matchAll(/\*\d+\r\n\$\d+\r\n([A-Za-z]+)\r\n/g)) note(['명령', m[1].toUpperCase() + (k.frozen ? '(버려짐)' : '')]);
      if (k.frozen || mode === 'down') return; if (k.held) k.held.push(d); else if (k.up) k.up.write(d); else k.pending.push(new Uint8Array(d));
    },
    close(c) { if (conns.delete(c.data) && c.data.up) { note(['끊김']); c.data.up.end(); } }, error() {},
  } });
  return { url: `redis://127.0.0.1:${server.port}/15`, freeze: () => conns.forEach((k) => { k.frozen = true; }), hold: () => conns.forEach((k) => { k.held ??= []; }), release: () => conns.forEach((k) => { for (const d of k.held ?? []) k.up?.write(d); k.held = null; }), drop: () => conns.forEach((k) => k.up?.end()), down: () => { mode = 'down'; conns.forEach((k) => k.up?.end()); }, up: () => { mode = 'pass'; }, stop: () => server.stop(true) };
}
const until = async (f, ms = 12000) => { const end = Date.now() + ms; while (Date.now() < end) { if (f()) return true; await Bun.sleep(5); } return false; };
const scenarios = {
  '보통 기동과 전달': async ({ x, other, up }) => { await x.start(); await other(); x.broker.notify('u1'); await Bun.sleep(400); },
  '끊긴 뒤 자동으로 다시 붙음': async ({ x, p, other, up }) => { await x.start(); await other(); p.drop(); await until(() => !x.broker.isSubscribed); await up(); await other(); await Bun.sleep(300); },
  '반쯤 열린 연결': async ({ x, p, other, up }) => { await x.start(); p.freeze(); await until(() => !x.broker.isSubscribed); await up(); await other(); await Bun.sleep(300); },
  '2초 동안 Redis 없음': async ({ x, p, other, up }) => { await x.start(); p.down(); await Bun.sleep(2000); x.broker.notify('u1'); p.up(); await up(); await other(); await Bun.sleep(300); },
  '기동 때 Redis 없음': async ({ x, p, other, up }) => { p.down(); const s = x.start(); await Bun.sleep(1500); p.up(); await s; await up(); await other(); await Bun.sleep(300); },
  '첫 SUBSCRIBE 답 없음': async ({ x, p, other, up }) => { await x.sub.connect(); p.hold(); await x.start(); await up(); await other(); await Bun.sleep(300); },
  '첫 SUBSCRIBE의 늦은 답': async ({ x, p, other, up }) => { await x.sub.connect(); p.hold(); await x.start(); p.release(); await up(); await other(); await Bun.sleep(300); },
  '끊긴 채 닫기': async ({ x, p }) => { await x.start(); p.down(); await Bun.sleep(700); },
  '다시 거는 중에 닫기': async ({ x, p }) => { await x.start(); p.drop(); await until(() => x.events.filter((e) => e[1] === '연결').length > 1); p.hold(); await Bun.sleep(300); },
};
async function run(Broker, name) {
  const events = []; const t0 = performance.now(); const note = (e) => events.push([Math.round(performance.now() - t0), ...e]);
  const p = proxy(note); const channel = `cmp-${crypto.randomUUID()}`;
  const sub = new RedisClient(p.url, { maxRetries: 4294967295 }); const pub = new RedisClient(target.toString());
  const broker = new Broker({ publisher: pub, subscriber: sub, logger: { info: (e, f) => note(['info', e, JSON.stringify(f).replace(channel, 'C')]), warn: (e, f) => note(['warn', e, JSON.stringify(f).replace(channel, 'C')]) }, channel, instanceId: 'me', resubscribeCheckIntervalMs: 400, resubscribeSignalSpreadMs: 1 });
  broker.subscribe('u1', () => note(['신호 u1'])); broker.onSessionsRevoked((u) => note(['폐기', u]));
  const x = { broker, sub, events, start: async () => { await broker.start(); note(['기동 끝', broker.isSubscribed]); await Bun.sleep(40); } };
  let c = 0; const other = async () => { const at = events.length; await admin.publish(channel, JSON.stringify({ v: 1, type: 'change', userId: 'u1', origin: 'other' })); await admin.publish(channel, JSON.stringify({ v: 1, type: 'revoked', userId: `r${++c}`, origin: 'other' })); await until(() => events.slice(at).some((e) => e[1] === '폐기'), 2000); };
  const up = async () => { if (!(await until(() => broker.isSubscribed))) note(['다시 구독 안 됨']); await Bun.sleep(30); };
  await scenarios[name]({ x, p, other, up });
  await broker.close(); note(['닫기 끝', broker.isSubscribed]); await Bun.sleep(700); note(['끝']);
  pub.close(); p.stop(); return events;
}
const shape = (l) => l.filter((e) => !(e[1] === '명령' && e[2] === 'PING')).map((e) => e.slice(1).join(' ')).join(' → ');
const only = process.env.ONLY;
const Next = process.env.CONTROL === '1' ? Old : New;
await Promise.all(Object.keys(scenarios).filter((s) => !only || s === only).map(async (s) => {
  const runs = async (B) => { const out = []; for (let i = 0; i < REPEAT; i++) out.push(await run(B, s)); return out; };
  const [a, b] = await Promise.all([runs(Old), runs(Next)]);
  const count = (l) => { const m = {}; for (const e of l) m[shape(e)] = (m[shape(e)] ?? 0) + 1; return m; };
  const ca = count(a), cb = count(b); const last = (l) => l.map((e) => e.at(-1)[0]).sort((x, y) => x - y);
  const extra = Object.keys(cb).filter((k) => !ca[k]);
  const firstPing = (l) => l.map((e) => { const i = e.findLastIndex((y) => y[1] === '연결'); const cmds = e.slice(i).filter((y) => y[1] === '명령').slice(0, 4).map((y) => y[2]); return cmds.join(' '); });
  console.log(`## ${s}: 옛 모양 ${Object.keys(ca).length}, 새 모양 ${Object.keys(cb).length}, 새 쪽에만 있는 모양 ${extra.length} | 끝난 때 옛 ${last(a)[0]}~${last(a).at(-1)} 새 ${last(b)[0]}~${last(b).at(-1)}ms`);
  if (process.env.SHOW) console.log('   ', JSON.stringify(ca), '\n    처음 명령 옛', JSON.stringify([...new Set(firstPing(a))]), '새', JSON.stringify([...new Set(firstPing(b))]));
  for (const k of extra) console.log('    새', cb[k], k); if (extra.length) for (const k of Object.keys(ca)) console.log('    옛', ca[k], k);
}));
process.exit(0);
