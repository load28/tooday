import { readFileSync } from 'node:fs'; import { connect, createServer } from 'node:net';
const { url, auth } = JSON.parse(readFileSync('/tmp/web.json', 'utf8'));
for (const keep of [Infinity, 9000, 400000]) {
  const proxy = createServer((c) => { const up = connect(3002, 'localhost'); let left = keep; c.pipe(up); c.on('error', () => {}); up.on('error', () => {}); up.on('data', (d) => { if (left <= 0) return; const part = d.subarray(0, left); left -= part.length; c.write(part, () => { if (left <= 0) { c.end(); up.destroy(); } }); }); up.on('end', () => c.end()); c.on('close', () => up.destroy()); });
  await new Promise((ok) => proxy.listen(3009, ok));
  for (const enc of ['identity', 'gzip']) console.log(`## [중간에 잘림] ${process.version} ${keep}바이트까지 ${enc}:`, await fetch(url.replace('3002', '3009'), { headers: { ...auth, 'accept-encoding': enc, connection: 'close' } }).then(async (r) => r.status + ' ' + r.headers.get('content-encoding') + ' ' + await r.json().then((d) => '성공으로 읽음 ' + d.result.data.tasks.length, (e) => '본문에서 실패 ' + e.name + ' ' + e.message + ' ' + (e.cause?.code ?? ''))));
  await new Promise((ok) => { proxy.close(ok); proxy.closeAllConnections?.(); });
}
