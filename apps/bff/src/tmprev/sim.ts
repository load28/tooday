// @ts-nocheck
import { jest, spyOn } from 'bun:test';
export function prng(a) { return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const flush = async (n) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
class Client {
  constructor(w) { this.w = w; this.connected = false; this.onconnect = null; this.regs = []; this.conn = null; this.mode = false; this.manual = false; this.attempt = null; }
  after(ms, f) { setTimeout(f, ms); }
  send(cmd, serve) {
    const { w } = this; const conn = this.conn; w.put('cmd', cmd);
    if (!this.connected) return Promise.reject(new Error('Connection closed'));
    return new Promise((ok, no) => {
      const pend = { no }; conn.pend.add(pend);
      const lat = w.latency();
      this.after(lat, () => {
        if (conn.dead || conn.frozen) return;
        const err = w.serverError(cmd); if (!err) serve?.(conn);
        this.after(w.latency(), () => { if (conn.dead || conn.frozen) return; conn.pend.delete(pend); err ? no(new Error(err)) : ok(1); });
      });
    });
  }
  connect() {
    if (this.connected) return Promise.resolve();
    if (this.attempt) return this.attempt.p;
    this.w.put('cmd', 'connect'); this.manual = false; return this.dial();
  }
  dial() {
    let ok, no; const p = new Promise((a, b) => { ok = a; no = b; }); p.catch(() => {}); const at = { p, no }; this.attempt = at;
    const tryOnce = () => { if (this.attempt !== at) return; if (this.w.down) return this.after(this.w.retry(), tryOnce);
      this.attempt = null; this.conn = { dead: false, frozen: false, pend: new Set(), sub: 0 }; this.w.conns.push(this.conn); this.conn.client = this; this.connected = true; this.mode = false; this.w.put('open'); this.onconnect?.call(this); ok(); };
    this.after(this.w.latency() + 1, tryOnce); return p;
  }
  drop(reason, auto) { const c = this.conn; if (!c || c.dead) return; c.dead = true; this.connected = false; this.mode = false; if (reason) for (const x of c.pend) x.no(new Error(reason)); c.pend.clear(); if (auto && !this.attempt) this.dial(); }
  close() { this.w.put('cmd', 'close'); this.manual = true; const a = this.attempt; this.attempt = null; a?.no(new Error('Connection closed')); this.drop('Connection closed', false); }
  ping() { return this.send('ping'); }
  subscribe(ch, l) { this.regs.push(l); const p = this.send('subscribe', (c) => { c.sub++; }); return p.then((x) => { this.mode = true; return x; }); }
  unsubscribe(ch) { if (!this.mode) { this.w.put('cmd', 'unsubscribe-throw'); throw new Error('not in subscriber mode'); } this.regs = []; return this.send('unsubscribe', (c) => { c.sub = 0; }).then((x) => { this.mode = false; return x; }); }
  receive(m) { const c = this.conn; if (!c || c.dead || c.frozen || !c.sub) return false; this.after(this.w.fixedLat, () => { if (!c.dead && !c.frozen) for (const l of [...this.regs]) l(m, 'sync'); }); return true; }
}
export async function run(Broker, seed, opt) {
  jest.useFakeTimers({ now: 0 }); jest.setSystemTime(0);
  const r = prng(seed), jit = prng(seed ^ 0x1234567), mr = prng(seed ^ 0x9e3779b9);
  spyOn(Math, 'random').mockImplementation(() => mr());
  const log = []; const put = (...x) => log.push([Date.now(), ...x]);
  const calm = seed % 5 === 0; const slow = r() < 0.3 ? 3000 : r() < 0.5 ? 40 : 4;
  const w = { put, down: r() < 0.25, conns: [], fixedLat: 1 + Math.floor(r() * 5), latency: () => 1 + Math.floor(jit() * slow * (jit() < 0.1 ? 3 : 1)), retry: () => 50 + Math.floor(jit() * 2000), serverError: () => (busy ? (jit() < 0.7 ? 'BUSY' : null) : jit() < (calm ? 0 : 0.03) ? 'ERR x' : null) };
  let busy = false, pubFail = false, closed = false; const sub = new Client(w); let newWarn = 0;
  if (r() < 0.4) { w.down = false; void sub.connect(); }
  const lg = (lv) => (e, f) => { if (e === 'sync_broker_listener_failed') { newWarn++; return; } put(lv, e, f); };
  const interval = [5000, 5000, 1000, 6000][Math.floor(r() * 4)];
  const broker = new Broker({ publisher: { publish: (c, m) => { put('pub', c, m); return pubFail ? Promise.reject(new Error('down')) : Promise.resolve(1); } }, subscriber: sub, logger: { info: lg('info'), warn: lg('warn') }, instanceId: 'me', resubscribeCheckIntervalMs: interval, resubscribeSignalSpreadMs: r() < 0.7 ? undefined : 700 });
  const offs = []; let id = 0; const live = new Map();
  const U = () => `u${Math.floor(r() * 4)}`;
  const listen = () => { const n = id++, u = U(), k = r(); let on = true; const off0 = broker.subscribe(u, () => { put('sig', n); if (k < 0.1) throw new Error('L'); if (k < 0.2) off(); else if (k < 0.27) offs[n % offs.length](); else if (k < 0.33 && id < 60) offs.push(broker.subscribe(u, () => put('sig', 'late', n))); }); const off = () => { put('off', n); live.delete(n); off0(); }; live.set(n, { u, at: Date.now(), k }); put('on', n, u); offs.push(off); if (r() < 0.3) { off(); if (r() < 0.5) { const o = broker.subscribe(u, () => put('sig', 're', n)); offs.push(o); if (r() < 0.5) off(); } } };
  const watch = () => { const n = id++, bad = r() < 0.2; const o = broker.onSessionsRevoked((u) => { put('rev', u, n); if (bad) throw new Error('R'); }); offs.push(o); };
  listen(); watch(); let seq = 0;
  void broker.start().then(() => put('started', broker.isSubscribed), (e) => put('START THREW', String(e)));
  const kinds = [
    [6, () => listen()], [2, () => watch()], [4, () => offs[Math.floor(r() * offs.length)]()],
    [5, () => broker.notify(U())], [3, () => broker.publishSessionsRevoked(U())],
    [10, () => { const x = r(); const m = x < 0.05 ? '{' : JSON.stringify({ v: 1, type: x < 0.6 ? 'change' : 'revoked', userId: U(), origin: x > 0.93 ? 'me' : 'other' }); sub.receive(m); }],
    [calm ? 1 : 4, () => sub.drop(r() < 0.5 ? 'Connection closed' : null, true)], [1, () => sub.drop(null, false)],
    [calm ? 0 : 3, () => { if (sub.conn) sub.conn.frozen = true; put('freeze'); }],
    [calm ? 0 : 2, () => { w.down = !w.down; if (w.down) sub.drop('Connection closed', true); }], [2, () => { w.down = false; }],
    [calm ? 0 : 2, () => { busy = !busy; }], [1, () => { pubFail = !pubFail; }],
    [1, () => { if (r() < 0.25 && !closed) { closed = true; void broker.close().then(() => put('closed', broker.isSubscribed), (e) => put('CLOSE THREW', String(e))); } }],
  ];
  const total = kinds.reduce((a, [n]) => a + n, 0);
  const until = async (t) => { for (;;) { const next = opt.next(); if (next === null || next > t) break; jest.advanceTimersToNextTimer(); await flush(opt.thin && r() < 0.3 ? Math.floor(r() * 6) : 60); } if (Date.now() < t) jest.advanceTimersByTime(t - Date.now()); };
  let t = 0; const steps = 15 + Math.floor(r() * 40);
  for (let i = 0; i < steps; i++) {
    t += r() < 0.3 ? 0 : Math.floor(r() ** 3 * 9000);
    while (Date.now() < t) { jest.advanceTimersByTime(Math.min(t - Date.now(), opt.grain)); await flush(opt.thin && r() < 0.3 ? Math.floor(r() * 6) : 40); }
    let x = r() * total; for (const [n, f] of kinds) { x -= n; if (x < 0) { f(); break; } }
    if (!opt.thin || r() < 0.5) await flush(40); put('st', broker.isSubscribed, sub.connected);
  }
  w.down = false; busy = false; calm || (w.serverError = () => null); w.latency = () => 1; put('heal');
  for (let k = 0; k < 26000; k += opt.grain) { jest.advanceTimersByTime(opt.grain); await flush(40); }
  put('end', broker.isSubscribed, sub.regs.length);
  if (!closed) { void broker.close().then(() => put('closed')); for (let k = 0; k < 6000; k += opt.grain) { jest.advanceTimersByTime(opt.grain); await flush(40); } }
  jest.clearAllTimers(); return { log, newWarn, closed };
}
