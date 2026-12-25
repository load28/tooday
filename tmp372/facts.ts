import { connect } from 'node:net';
import { createServer } from 'node:net';
import { account, at, base, cpuMs, mid, RANGE, realTitles, rssMb, post } from './lib.ts';
import { startChrome } from './chrome.ts';
const h = (r: Response) => ['content-encoding', 'content-length', 'transfer-encoding', 'vary', 'cache-control', 'etag', 'access-control-allow-origin'].map((k) => `${k}=${r.headers.get(k) ?? '-'}`).join(' ');
const me = await account(200, (i) => realTitles[i]!);
const big = await account(10000, (i) => realTitles[i]!, true);
const P = me.ps[0]!;
const lists: [string, unknown][] = [['task.snapshot', { kind: 'range', ...RANGE }], ['task.range', RANGE], ['task.changes', { cursor: 0 }], ['task.project', { projectId: P }], ['task.projects', undefined]];
const get = (url: string, headers: Record<string, string> = {}, method = 'GET') => fetch(url, { method, headers: { origin: 'http://localhost:3000', 'accept-encoding': 'gzip', ...headers }, decompress: false } as any);
const line = async (name: string, r: Response) => console.log(`## [머리] ${name}: ${r.status} ${(await r.arrayBuffer()).byteLength}바이트 ${h(r)}`);
for (const [p, i] of lists) await line(p, await get(at(p, i), me.auth));
for (const enc of ['', 'identity', 'br', 'br, zstd', 'gzip;q=0', 'deflate', '*', 'gzip, deflate, br, zstd']) await line(`task.projects Accept-Encoding "${enc}"`, await get(at('task.projects'), { ...me.auth, 'accept-encoding': enc }));
{ const s = connect(3002, 'localhost'); s.write(`GET /trpc/task.projects HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nAuthorization: Bearer ${me.accessToken}\r\n\r\n`); let t = ''; for await (const c of s) t += c.toString('latin1'); console.log('## [머리] Accept-Encoding 헤더가 없는 요청:', t.split('\r\n\r\n')[0]!.split('\r\n').filter((l) => /HTTP|content-enc|vary|length|transfer/i.test(l)).join(' ')); }
await line('토큰 없음 401', await get(at('task.projects')));
await line('틀린 입력 400', await get(at('task.range', { from: 'x', to: 'y' }), me.auth));
await line('없는 프로젝트 404', await get(at('task.project', { projectId: crypto.randomUUID() }), me.auth));
await line('다른 계정 409', await get(base + 'task.projects?account=zzzz', me.auth));
await line('HEAD', await get(at('task.projects'), me.auth, 'HEAD'));
await line('POST', await fetch(at('task.projects'), { method: 'POST', headers: { ...me.auth, 'content-type': 'application/json', origin: 'http://localhost:3000' }, body: '{}' }));
await line('OPTIONS', await get(at('task.projects'), { 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' }, 'OPTIONS'));
await line('auth.getCurrentUser', await get(at('auth.getCurrentUser'), me.auth));
await line('task.insights', await get(at('task.insights', { today: '2026-12-25', days: 7 }), me.auth));
await line('pub.appConfig', await get(at('pub.appConfig')));
for (const p of ['auth.getCurrentUser,task.projects', 'task.projects,auth.getCurrentUser', 'task.projects%2Cauth.getCurrentUser', 'task.projects,task.projects', 'task.projects']) await line(`배치 ${p}`, await get(`${base}${p}?batch=1&input=%7B%7D`, me.auth));
for (const p of ['task.projects/', 'task%2Eprojects', '/task.projects', 'TASK.projects']) await line(`경로 ${p}`, await get(base + p, me.auth));

const MARK = 'zqxmark';
const day = '2031-03-07', id = '01980000-0000-7000-8000-0000000abcde';
const shown: [string, unknown, string[]][] = [['task.snapshot', { kind: 'range', from: day, to: day, extra: MARK }, [day]], ['task.snapshot', { kind: 'task', id, extra: MARK }, [id]], ['task.snapshot', { kind: 'project', projectId: id, extra: MARK }, [id]], ['task.snapshot', { kind: 'projects', extra: MARK }, []], ['task.range', { from: day, to: day, extra: MARK }, [day]], ['task.changes', { cursor: 7654321, limit: 765, extra: MARK }, ['7654321', '765']], ['task.changes', { cursor: 0, extra: MARK }, []], ['task.project', { projectId: P, extra: MARK }, []], ['task.projects', undefined, []]];
for (const [p, i, sent] of shown) {
  const u = at(p, i); const r = await get(u + (u.includes('?') ? '&' : '?') + `q=${MARK}`, { ...me.auth, 'accept-encoding': 'identity', 'user-agent': MARK, referer: `http://localhost:3000/${MARK}`, 'x-request-id': MARK + '00000000', 'x-forwarded-for': '203.0.113.77', cookie: `a=${MARK}` });
  const t = await r.text();
  const secrets = { access: me.accessToken, refresh: me.refreshToken, 서명: me.accessToken.split('.')[2]!, email: me.email, 이름: '김측정자', userId: me.user.id, ip: '203.0.113.77' };
  console.log(`## [되돌림] ${p} ${JSON.stringify(i) ?? ''}: ${r.status} ${t.length}자, 보낸 값 ${[MARK, ...sent].filter((s) => t.includes(s)).join(',') || '없음'}, 비밀 ${Object.entries(secrets).filter(([, s]) => t.includes(s)).map(([k]) => k).join(',') || '없음'}`);
}

for (const enc of ['identity', 'gzip']) {
  const first: number[] = []; let head = '';
  for (let i = 0; i < 5; i++) { const stop = new AbortController(); const t = performance.now(); const r = await fetch('http://localhost:3002/sync/events', { headers: { ...me.auth, 'accept-encoding': enc }, signal: stop.signal, decompress: false } as any); const reader = r.body!.getReader(); const { value } = await reader.read(); first.push(performance.now() - t); head = `${r.status} ${r.headers.get('content-encoding')} ${JSON.stringify(new TextDecoder().decode(value).slice(0, 40))}`; stop.abort(); await Bun.sleep(100); }
  console.log(`## [SSE] ${enc}: 첫 신호 ${mid(first).toFixed(1)}ms ${head}`);
}

const bigUrl = at('task.snapshot', { kind: 'project', projectId: big.ps[0] });
const small = at('task.projects');
for (const enc of ['identity', 'gzip', 'gzip', 'identity']) for (const n of [1, 4]) {
  let on = true, done = 0; const c0 = cpuMs(), t0 = performance.now();
  const loops = Array.from({ length: n }, async () => { while (on) { const r = await get(bigUrl, { ...big.auth, 'accept-encoding': enc }); await r.arrayBuffer(); if (!r.ok) throw new Error('big ' + r.status); done++; } });
  const health: number[] = [], other: number[] = [];
  while (performance.now() - t0 < 8000) { let t = performance.now(); await (await get('http://localhost:3002/health')).text(); health.push(performance.now() - t); t = performance.now(); await (await get(small, { ...me.auth, 'accept-encoding': enc })).arrayBuffer(); other.push(performance.now() - t); await Bun.sleep(5); }
  on = false; await Promise.all(loops); const s = (performance.now() - t0) / 1000;
  console.log(`## [다른 요청] 1만 개를 ${n}명이 잇달아 ${enc}: 큰 답 ${(done / s).toFixed(1)}/초, BFF CPU ${((cpuMs() - c0) / done).toFixed(1)}ms/번 | /health 가운데 ${mid(health).toFixed(1)} p95 ${mid(health, 0.95).toFixed(1)} 최대 ${Math.max(...health).toFixed(0)}ms | 다른 사람의 projects ${mid(other).toFixed(1)} p95 ${mid(other, 0.95).toFixed(1)} 최대 ${Math.max(...other).toFixed(0)}ms | RSS ${rssMb()}MB`);
}

for (const enc of ['identity', 'gzip']) {
  const before = rssMb();
  for (let round = 0; round < 60; round++) await Promise.all(Array.from({ length: 5 }, () => new Promise<void>((ok) => {
    const s = connect(3002, 'localhost'); s.on('error', () => ok()); s.on('close', () => ok());
    s.write(`GET ${bigUrl.slice('http://localhost:3002'.length)} HTTP/1.1\r\nHost: localhost\r\nAccept-Encoding: ${enc}\r\nAuthorization: Bearer ${big.accessToken}\r\n\r\n`);
    s.once('data', () => (round % 2 ? s.destroy() : setTimeout(() => s.resetAndDestroy(), 5)));
  })));
  await Bun.sleep(2000);
  const t = performance.now(); const r = await get(bigUrl, { ...big.auth, 'accept-encoding': enc }); const b = (await r.arrayBuffer()).byteLength;
  console.log(`## [끊김] ${enc}로 받다가 300번 끊음: 그 뒤 ${r.status} ${b}바이트 ${(performance.now() - t).toFixed(0)}ms, RSS ${before} → ${rssMb()}MB`);
}
{
  const slow = await Promise.all(Array.from({ length: 10 }, async () => { const s = connect(3002, 'localhost'); s.pause(); s.write(`GET ${bigUrl.slice('http://localhost:3002'.length)} HTTP/1.1\r\nHost: localhost\r\nAccept-Encoding: gzip\r\nAuthorization: Bearer ${big.accessToken}\r\n\r\n`); return s; }));
  await Bun.sleep(3000); const t = performance.now(); const r = await get(bigUrl, big.auth); await r.arrayBuffer();
  console.log(`## [느린 손님] 받지 않는 연결 10개를 둔 채: ${r.status} ${(performance.now() - t).toFixed(0)}ms RSS ${rssMb()}MB`); for (const s of slow) s.destroy();
}

createServer((c) => { const up = connect(3002, 'localhost'); let left = 9000; c.pipe(up); c.on('error', () => {}); up.on('error', () => {}); up.on('data', (d: Buffer) => { const part = d.subarray(0, left); left -= part.length; c.write(part, () => { if (left <= 0) { c.end(); up.destroy(); } }); }); c.on('close', () => up.destroy()); }).listen(3009);
Bun.serve({ port: 3000, fetch: () => new Response('<p>x</p>', { headers: { 'content-type': 'text/html' } }) });
const chrome = startChrome({ origins: ['http://localhost:3000'], hostsOnThisMachine: '*.tooday.test' }); const page = (await chrome.openPage()) as any; await page.send('Network.enable'); await page.open('http://localhost:3000/');
const cut = bigUrl.replace('3002', '3009');
for (const enc of ['identity', 'gzip']) {
  await page.send('Network.setExtraHTTPHeaders', { headers: { 'accept-encoding': enc } });
  console.log(`## [중간에 잘림] Chrome ${enc}:`, await page.evaluate(`fetch(${JSON.stringify(cut)},{headers:{authorization:'Bearer ${big.accessToken}'}}).then(async r=>{const e=r.status;try{const d=await r.json();return e+' 성공으로 읽음 '+d.result.data.tasks.length}catch(x){return e+' 본문에서 실패 '+x.name+' '+x.message}},x=>'fetch 실패 '+x.message)`));
}
await Bun.write('/tmp/web.json', JSON.stringify({ cut, big: { url: bigUrl, auth: big.auth }, me: { url: at('task.snapshot', { kind: 'range', ...RANGE }), auth: me.auth } }));
process.exit(0);
