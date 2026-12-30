import fs from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
const [, , proto, port, target, idleMs] = process.argv;
const log = (e, v) => fs.appendFileSync('/tmp/sse.log', `${JSON.stringify({ t: Date.now(), e, v })}\n`);
const ctl = () => { try { return fs.readFileSync('/tmp/ctl', 'utf8'); } catch { return ''; } };
const live = new Set();
process.on('SIGUSR2', () => { for (const end of live) end(); });
const handler = (req, res) => {
  const sse = req.url.startsWith('/sync/events');
  if (sse) log('open', req.httpVersion);
  if (sse && ctl() === 'hang') { log('hang'); res.on('close', () => log('close')); return; }
  if (sse && ctl() === 'refuse') { log('refuse'); log('close'); req.socket.destroy(); return; }
  if (sse) { const end = () => { log('cut'); res.end(); }; live.add(end); res.on('close', () => live.delete(end)); }
  const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !k.startsWith(':') && k !== 'connection'));
  headers.host = req.headers[':authority'] ?? req.headers.host;
  let timer;
  const idle = () => { clearTimeout(timer); if (sse && Number(idleMs)) timer = setTimeout(() => { log('idle'); if (!res.headersSent) { res.writeHead(504); res.end(); } else if (proto === 'h2') res.stream.end(); else res.end(); }, Number(idleMs)); };
  idle();
  const up = http.request({ host: '127.0.0.1', port: target, path: req.url, method: req.method, headers, agent: false }, (r) => {
    const h = { ...r.headers };
    for (const k of ['connection', 'transfer-encoding', 'keep-alive']) delete h[k];
    res.writeHead(r.statusCode, h);
    r.on('data', (b) => { idle(); if (sse && String(b).includes('retry: 30000')) log('full'); else if (sse && String(b).includes('retry:')) log('seated'); res.write(b); });
    r.on('end', () => res.end());
    r.on('error', () => {});
  });
  up.on('error', () => { if (!res.headersSent && !res.destroyed) { try { res.writeHead(502); } catch {} } res.end(); });
  req.pipe(up);
  res.on('close', () => { clearTimeout(timer); if (sse) log('close'); up.destroy(); });
};
const tls = () => ({ key: fs.readFileSync('/tmp/key.pem'), cert: fs.readFileSync('/tmp/cert.pem'), allowHTTP1: true });
const server = proto === 'h2' ? http2.createSecureServer(tls(), handler) : http.createServer(handler);
server.on('error', (e) => { console.error(e); process.exit(1); });
server.on('sessionError', () => {});
process.on('uncaughtException', (e) => console.error('front', e.message));
server.listen(Number(port), '0.0.0.0');
