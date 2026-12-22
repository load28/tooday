import { createServer } from 'node:http';
const s = createServer((q, r) => { if (q.url === '/body') { r.writeHead(200); r.write('x'); } });
await new Promise((r) => s.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${s.address().port}`;
const caller = new AbortController();
const MS = 1500;
const modes = {
  timeoutOnly: () => AbortSignal.timeout(MS),
  any: () => AbortSignal.any([caller.signal, AbortSignal.timeout(MS)]),
};
const outcome = (p, t0) => Promise.race([
  p.then(() => 'resolved', (e) => `${e.name} @${Date.now() - t0}ms`),
  new Promise((r) => setTimeout(() => r('STILL PENDING @6s'), 6000)),
]);
for (const [name, make] of Object.entries(modes))
  for (const path of ['/head', '/body'])
    for (const gc of [false, true]) {
      const t0 = Date.now();
      const p = (async () => { const r = await fetch(base + path, { signal: make() }); await r.text(); })();
      const o = outcome(p, t0);
      const iv = gc ? setInterval(() => globalThis.gc(), 50) : undefined;
      console.log(name, path, gc ? 'gc' : '-', await o);
      clearInterval(iv);
    }
s.closeAllConnections(); process.exit(0);
