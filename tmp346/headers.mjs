import http from 'node:http';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import zlib from 'node:zlib';
const un = { br: zlib.brotliDecompressSync, gzip: zlib.gunzipSync };
const roots = { main: '/tmp/pub-main', new: '/tmp/pub-new' };
const ports = { main: 3100, new: 3200 };
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const names = Object.fromEntries(Object.entries(roots).map(([k, r]) => [k, walk(r).map((f) => relative(r, f)).sort()]));
const base = names.new.filter((n) => !/\.(gz|br)$/.test(n));
console.log('## 파일', names.main.length, '->', names.new.length, '| 압축본을 뺀 이름이 같음', JSON.stringify(base) === JSON.stringify(names.main));
console.log('## 내용이 다른 파일', base.filter((n) => !readFileSync(join(roots.main, n)).equals(readFileSync(join(roots.new, n)))).length);
const ext = {}; for (const n of names.new) { const e = n.replace(/^.*?(\.[a-z0-9]+(\.(gz|br))?)$/, '$1'); ext[e] = (ext[e] ?? 0) + 1; }
console.log('## 확장자', JSON.stringify(ext), '| map', names.new.filter((n) => n.includes('.map')).length, 'html', names.new.filter((n) => n.includes('.html')).length, '점으로 시작', names.new.filter((n) => /(^|\/)\./.test(n)).length);
const size = (r, ns) => ns.reduce((s, n) => s + statSync(join(r, n)).size, 0);
console.log('## 바이트', size(roots.main, names.main), '->', size(roots.new, names.new));
let same = 0, bigger = 0; for (const n of names.new.filter((x) => /\.(gz|br)$/.test(x))) { const o = readFileSync(join(roots.new, n.replace(/\.(gz|br)$/, ''))); const c = readFileSync(join(roots.new, n)); if (un[n.endsWith('.br') ? 'br' : 'gzip'](c).equals(o)) same++; if (c.length >= o.length) bigger++; }
console.log('## 풀면 원본과 같은 압축본', same, '원본보다 큰 압축본', bigger);
console.log('## 1024 이상인데 압축본이 없는 것', JSON.stringify(Object.entries(Object.groupBy(base.filter((n) => statSync(join(roots.new, n)).size >= 1024 && !existsSync(join(roots.new, n + '.br'))), (n) => n.split('.').at(-1))).map(([k, v]) => [k, v.length])));
const ask = (side, path, headers = {}, method = 'GET') => new Promise((res, rej) => { const r = http.request({ port: ports[side], path, method, headers, agent: false }, (m) => { const c = []; m.on('data', (d) => c.push(d)); m.on('end', () => res({ s: m.statusCode, h: m.headers, b: Buffer.concat(c) })); }); r.on('error', rej); r.end(); });
const pick = (h) => { const { date, 'content-encoding': _, 'content-length': __, etag, 'last-modified': ___, ...rest } = h; return JSON.stringify(Object.entries(rest).sort()); };
const big = '/' + base.filter((n) => n.endsWith('.js')).sort((a, b) => statSync(join(roots.new, b)).size - statSync(join(roots.new, a)).size)[0];
const css = '/' + base.find((n) => n.endsWith('.css')); const woff = '/' + base.find((n) => n.endsWith('.woff2')); const small = '/' + base.find((n) => n.endsWith('.js') && statSync(join(roots.new, n)).size < 1024);
const plain = readFileSync(join(roots.new, big));
for (const ae of [undefined, 'identity', '*', 'gzip', 'br', 'BR', 'gzip, deflate, br, zstd', 'gzip;q=1, br;q=0.5', 'br;q=0, gzip', 'br;q=0', 'br;q=0, gzip;q=0', 'br;q=0.0,gzip;q=0.001', 'deflate', 'zstd', 'gzip ; q=0'])
  for (const method of ['GET', 'HEAD']) {
    const h = ae === undefined ? {} : { 'accept-encoding': ae };
    const [m, n] = [await ask('main', big, h, method), await ask('new', big, h, method)];
    const ce = n.h['content-encoding']; const body = method === 'HEAD' ? n.b.length === 0 : (ce ? un[ce](n.b) : n.b).equals(plain) && Number(n.h['content-length']) === n.b.length;
    const re = await ask('new', big, { ...h, 'if-none-match': n.h.etag }, method);
    console.log(`## ${method} AE=${ae} -> ${n.s} CE=${ce} CL=${n.h['content-length']} 본문 맞음 ${body} vary=${n.h.vary} etag=${n.h.etag?.slice(0, 7)} 다시 ${re.s}/${re.b.length} vary=${re.h.vary} | 나머지 헤더가 main과 같음 ${pick(m.h) === pick(n.h)}`);
  }
console.log('## 헤더 전체', JSON.stringify((await ask('new', big, { 'accept-encoding': 'br' })).h));
for (const side of ['main', 'new']) { const r = await ask(side, big, { 'accept-encoding': 'br', range: 'bytes=0-99' }); console.log(`## ${side} Range ${r.s} CE=${r.h['content-encoding']} ${r.b.length} content-range=${r.h['content-range']} accept-ranges=${r.h['accept-ranges']}`); }
for (const p of [css, woff, small, '/robots.txt', '/manifest.json', '/favicon.ico', '/logo512.png', '/assets/none.js', '/login']) { const [m, n] = [await ask('main', p, { 'accept-encoding': 'gzip, br' }), await ask('new', p, { 'accept-encoding': 'gzip, br' })]; console.log(`## ${p} ${m.s}->${n.s} CE=${n.h['content-encoding']} ${m.b.length}->${n.b.length} ct=${n.h['content-type']} cc=${n.h['cache-control']} vary=${n.h.vary} csp=${Boolean(n.h['content-security-policy'])} | 헤더 이름이 같음 ${JSON.stringify(Object.keys(m.h).filter((k) => !/content-(length|encoding)/.test(k)).sort()) === JSON.stringify(Object.keys(n.h).filter((k) => !/content-(length|encoding)/.test(k)).sort())}`); }
for (const p of [big + '.br', big + '.gz', big + '.map', big + '.zst']) { const r = await ask('new', p); console.log(`## 직접 ${p.split('.').at(-1)} ${r.s} CE=${r.h['content-encoding']} ct=${r.h['content-type']} cc=${r.h['cache-control']}`); }
for (const [from, to] of [['new', 'main'], ['main', 'new']]) { const a = await ask(from, big, { 'accept-encoding': 'br' }); const inm = await ask(to, big, { 'accept-encoding': 'br', 'if-none-match': a.h.etag }); const both = await ask(to, big, { 'accept-encoding': 'br', 'if-none-match': a.h.etag, 'if-modified-since': a.h['last-modified'] }); console.log(`## ${from}에서 받은 ETag로 ${to}에: ${inm.s} ${inm.b.length}, 날짜도 함께 ${both.s} ${both.b.length} CE=${both.h['content-encoding']}`); }
const c = async (side) => { const t = performance.now(); for (let i = 0; i < 300; i++) await ask(side, big, { 'accept-encoding': 'br' }); return ((performance.now() - t) / 300).toFixed(2); };
console.log('## 큰 파일 한 번(차례로 300번 평균) main', await c('main'), 'ms new', await c('new'), 'ms');
