import { readFileSync } from 'node:fs';
const { cut, big, me } = JSON.parse(readFileSync('/tmp/web.json', 'utf8'));
const mid = (a) => a.sort((x, y) => x - y)[a.length >> 1];
console.log('## [Node]', process.version);
for (const [name, x, n] of [['200개', me, 300], ['1만 개', big, 25]]) for (const enc of ['identity', undefined, undefined, 'identity']) {
  const got = []; let ce; const c0 = process.cpuUsage();
  for (let i = 0; i < n; i++) { const t = performance.now(); const r = await fetch(x.url, { headers: { ...x.auth, ...(enc && { 'accept-encoding': enc }) } }); const d = await r.json(); ce = r.headers.get('content-encoding'); got.push(performance.now() - t); if (!d.result.data.tasks.length) throw new Error('0'); }
  const c = process.cpuUsage(c0); console.log(`## [Node] ${name} ${enc ?? 'Node의 기본값'} (답 ${ce}): ${mid(got).toFixed(2)}ms, 웹 쪽 CPU ${((c.user + c.system) / 1000 / n).toFixed(2)}ms/번`);
}
for (const enc of ['identity', 'gzip']) console.log(`## [중간에 잘림] Node ${enc}:`, await fetch(cut, { headers: { ...big.auth, 'accept-encoding': enc } }).then((r) => r.json()).then((d) => '성공으로 읽음 ' + d.result.data.tasks.length, (e) => '실패 ' + e.name + ' ' + e.message + ' ' + (e.cause?.code ?? '')));
const r = await fetch(me.url.split('?')[0] + '?x=1'); const copy = new Response(await r.text(), r); console.log('## [Node] 401을 다시 담은 답', r.status, r.headers.get('content-encoding'), (await copy.json()).error?.data?.code ?? 'x');
