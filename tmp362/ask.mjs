import http from 'node:http';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
const ports = { main: 3100, pr: 3200 };
const ask = (side, path, headers = {}, method = 'GET') => new Promise((ok, no) => { const r = http.request({ host: '127.0.0.1', port: ports[side], path, method, headers, agent: false }, (m) => { const c = []; m.on('data', (d) => c.push(d)); m.on('end', () => ok({ s: m.statusCode, h: m.headers, b: Buffer.concat(c) })); }); r.on('error', no); r.end(); });
const list = (n) => execSync(`docker exec ${n} sh -c 'cd /app/.output/public && find . -type f -exec sha256sum {} +'`).toString().trim().split('\n').map((l) => l.split(/\s+/)).map(([h, f]) => [f.slice(1), h]);
const files = { main: new Map(list('main')), pr: new Map(list('pr')) };
const packed = (f) => /\.(br|gz)$/.test(f);
const plainPr = [...files.pr].filter(([f]) => !packed(f));
console.log('## 파일', files.main.size, files.pr.size, '| 원본 이름·내용이 main과 같음', plainPr.length === files.main.size && plainPr.every(([f, h]) => files.main.get(f) === h));
const un = { br: zlib.brotliDecompressSync, gzip: zlib.gunzipSync };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const AEs = [undefined, '', 'identity', 'br', 'gzip', 'gzip, deflate, br, zstd', 'br;q=0', 'br;q=0, gzip', 'gzip;q=0, br;q=0', 'identity;q=0, br', '*;q=0', 'x-gzip'];
let asked = 0; const bad = []; const tally = {};
const ignore = new Set(['date', 'content-encoding', 'content-length', 'etag', 'last-modified', 'connection', 'keep-alive']);
const rest = (h) => JSON.stringify(Object.entries(h).filter(([k]) => !ignore.has(k)).sort());
for (const [f, h] of plainPr) for (const ae of AEs) {
  const hd = ae === undefined ? {} : { 'accept-encoding': ae };
  const [m, g, d] = await Promise.all([ask('main', f, hd), ask('pr', f, hd), ask('pr', f, hd, 'HEAD')]); asked++;
  const ce = g.h['content-encoding']; const why = [];
  if (g.s !== 200 || sha(ce ? un[ce](g.b) : g.b) !== h) why.push('본문');
  if (Number(g.h['content-length']) !== g.b.length) why.push('길이');
  if (rest(m.h) !== rest(g.h)) why.push('main과 다른 헤더 ' + rest(m.h) + rest(g.h));
  const nd = ({ date, ...x }) => JSON.stringify(x); if (nd(d.h) !== nd(g.h) || d.b.length || d.s !== 200) why.push('HEAD');
  if (ce && !new RegExp(`\\b${ce}\\b`).test(ae ?? '')) why.push('받는다고 안 한 방식');
  if (ce && new RegExp(`\\b${ce};q=0\\b`).test(ae)) why.push('q=0');
  if (ce && g.h.vary !== 'Accept-Encoding') why.push('Vary');
  const n = await ask('pr', f, { ...hd, 'if-none-match': g.h.etag }); if (n.s !== 304 || n.b.length || n.h.vary !== g.h.vary) why.push(`304 ${n.s}`);
  if (why.length) bad.push([f, ae, why]);
  const k = `${f.split('.').at(-1)}|${ae}|CE=${ce}|vary=${g.h.vary}`; tally[k] = (tally[k] ?? 0) + 1;
}
console.log('## 물은 조합', asked, '어긋난 것', bad.length, JSON.stringify(bad.slice(0, 5)));
for (const [k, n] of Object.entries(tally).filter(([k]) => /^(js|css|png)/.test(k))) console.log('##   ', k, n);
const big = plainPr.map(([f]) => f).filter((f) => f.endsWith('.js')); const sizes = await Promise.all(big.map(async (f) => [(await ask('pr', f)).b.length, f])); const B = sizes.sort((a, b) => b[0] - a[0])[0][1];
const e = await Promise.all(['identity', 'br', 'gzip'].map(async (ae) => { const r = await ask('pr', B, { 'accept-encoding': ae }); return [ae, r.b.length, r.h.etag, r.h['last-modified']]; })); console.log('## 큰 파일', B, JSON.stringify(e));
console.log('## 다른 방식의 ETag로 물으면', (await ask('pr', B, { 'accept-encoding': 'gzip', 'if-none-match': e[1][2] })).s, '| 304 헤더', JSON.stringify((await ask('pr', B, { 'accept-encoding': 'br', 'if-none-match': e[1][2] })).h));
let cross = {};
for (const [from, to] of [['main', 'pr'], ['pr', 'main']]) for (const [f, h] of plainPr) for (const a1 of ['identity', 'br']) for (const a2 of ['identity', 'br', 'gzip']) {
  const c = await ask(from, f, { 'accept-encoding': a1 }); const kept = sha(c.h['content-encoding'] ? un[c.h['content-encoding']](c.b) : c.b);
  const r = await ask(to, f, { 'accept-encoding': a2, 'if-none-match': c.h.etag, 'if-modified-since': c.h['last-modified'] });
  const got = r.s === 304 ? kept : sha(r.h['content-encoding'] ? un[r.h['content-encoding']](r.b) : r.b);
  const k = `${from}→${to} ${r.s} ${got === h ? '맞는 내용' : '틀린 내용'}`; cross[k] = (cross[k] ?? 0) + 1;
}
console.log('## 섞인 Pod', JSON.stringify(cross));
for (const side of ['main', 'pr']) for (const p of ['/login', '/', '/assets/none.js', '/assets/', '/none', '/robots.txt', '/robots.txt.br', B + '.br', B + '.gz', B + '.map', '/index.html', '/index.html.br', '/%2e%2e/server/index.mjs.br']) { const r = await ask(side, p, { 'accept-encoding': 'gzip, br' }); console.log(`## ${side} ${p.replace(/.*index-.*\.js/, '큰파일')} ${r.s} ${r.b.length}바이트 CE=${r.h['content-encoding']} ct=${r.h['content-type']} cc=${r.h['cache-control']} vary=${r.h.vary} nosniff=${r.h['x-content-type-options']}`); }
