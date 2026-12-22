import { readFileSync } from 'node:fs';
const source = readFileSync('apps/web/src/app/trpc.ts', 'utf8');
const start = source.indexOf('export const BFF_REQUEST_TIMEOUT_MS');
const end = source.indexOf('\n}\n', start) + 3;
const ts = source.slice(start, end).replace('30_000', '1_000');
if (!ts.includes('AbortSignal.any')) throw new Error('extract failed');
const js = new Bun.Transpiler({ loader: 'ts', minifyWhitespace: false, deadCodeElimination: false }).transformSync(ts).replace('export const', 'const').replace(/export \{[^}]*\};?/, '');
const page = `<!doctype html><script type="module">
${js}
const out = {};
const unhandled = [];
addEventListener('unhandledrejection', (e) => unhandled.push(String(e.reason)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const time = async (work) => { const t0 = performance.now(); try { const v = await work(); return { ok: v, ms: Math.round(performance.now() - t0) }; } catch (e) { return { error: e.name, isError: e instanceof Error, ms: Math.round(performance.now() - t0) }; } };
let sseEvents = 0; let sseErrors = 0;
const es = new EventSource('/sse'); es.onmessage = () => sseEvents++; es.onerror = () => sseErrors++;
out.head = await time(() => fetchBff('/head'));
out.headWithCaller = await time(() => fetchBff('/head', { signal: new AbortController().signal }));
out.body = await time(async () => (await fetchBff('/body')).text());
const c = new AbortController(); setTimeout(() => c.abort(), 200);
out.callerAbort = await time(() => fetchBff('/head', { signal: c.signal }));
out.unauthorizedReadFirst = await time(async () => { const res = await fetchBff('/401'); const u = new Response(await res.text(), res); await sleep(1500); return [u.status, u.headers.get('x-request-id'), await u.json()]; });
out.unauthorizedNotRead = await time(async () => { const res = await fetchBff('/401slow'); await sleep(1500); return [res.status, await res.text()]; });
out.lateRefresh = await time(() => fetchBff('/late-cookie', { method: 'POST' }));
await sleep(1500);
out.cookieAfterLateRefresh = document.cookie;
out.lateRefreshNoLimit = await time(async () => (await fetch('/late-cookie', { method: 'POST' })).status);
out.cookieWithoutLimit = document.cookie;
out.unreadBodyOk = await time(async () => (await fetchBff('/body')).ok);
await sleep(1500);
out.sse = { sseEvents, sseErrors, readyState: es.readyState };
out.unhandled = unhandled;
await fetch('/done', { method: 'POST', body: JSON.stringify(out, null, 1) });
</script>`;
const server = Bun.serve({
  port: 0,
  idleTimeout: 60,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const json = { 'content-type': 'application/json', 'x-request-id': 'req-1' };
    if (pathname === '/') return new Response(page, { headers: { 'content-type': 'text/html' } });
    if (pathname === '/head') return new Promise<Response>(() => {});
    if (pathname === '/body') return new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('{')) }), { headers: json });
    if (pathname === '/401') return new Response('{"a":1}', { status: 401, headers: json });
    if (pathname === '/401slow') return new Response(new ReadableStream({ start: (c) => { c.enqueue(new TextEncoder().encode('{"a"')); setTimeout(() => { try { c.enqueue(new TextEncoder().encode(':1}')); c.close(); } catch {} }, 300); } }), { status: 401, headers: json });
    if (pathname === '/late-cookie') { await Bun.sleep(1500); return new Response('{}', { headers: { ...json, 'set-cookie': 'rotated=yes; Path=/' } }); }
    if (pathname === '/sse') return new Response(new ReadableStream({ start: (c) => { setInterval(() => { try { c.enqueue(new TextEncoder().encode('data: x\n\n')); } catch {} }, 500); } }), { headers: { 'content-type': 'text/event-stream' } });
    if (pathname === '/done') { console.log(await request.text()); setTimeout(() => process.exit(0), 100); return new Response('ok'); }
    return new Response('', { status: 404 });
  },
});
console.log(js);
Bun.spawn(['google-chrome', '--headless=new', '--no-sandbox', '--disable-gpu', '--user-data-dir=/tmp/chrome', `http://localhost:${server.port}/`], { stdout: 'ignore', stderr: 'ignore' });
setTimeout(() => { console.log('NO RESULT'); process.exit(1); }, 60_000);
