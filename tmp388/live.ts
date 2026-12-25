import { readFileSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { account, at, bffPid, cpuMs, mid, realTitles, rssMb } from './lib.ts';
const mode = process.argv[2];
const big = await account(10000, (i) => realTitles[i]!, true);
const url = at('task.snapshot', { kind: 'project', projectId: big.ps[0] });
const mids = await account(1000, (i) => realTitles[i]!, true);
const url1 = at('task.snapshot', { kind: 'project', projectId: mids.ps[0] });
const raw = (enc: string) => `GET ${url.slice('http://localhost:3002'.length)} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nAccept-Encoding: ${enc}\r\nAuthorization: Bearer ${big.accessToken}\r\n\r\n`;
if (mode === 'lag') {
  for (const [name, u, a] of [['1만 개', url, big.auth], ['1,000개', url1, mids.auth]] as const) for (const enc of ['identity', 'gzip', 'gzip', 'identity']) {
    rmSync('/tmp/lag.txt', { force: true }); let on = true, done = 0; const c0 = cpuMs(), t0 = performance.now(); const times: number[] = [];
    const loops = Array.from({ length: 4 }, async () => { while (on) { const t = performance.now(); const r = await fetch(u, { headers: { ...a, 'accept-encoding': enc }, decompress: false } as any); await r.arrayBuffer(); if (!r.ok) throw new Error(String(r.status)); times.push(performance.now() - t); done++; } });
    await Bun.sleep(6000); on = false; await Promise.all(loops); const s = (performance.now() - t0) / 1000;
    const rows = readFileSync('/tmp/lag.txt', 'utf8').trim().split('\n').map((l) => l.split(' ').map(Number));
    console.log(`## [루프] ${name} 넷이 ${enc}: ${(done / s).toFixed(0)}/초, 답 가운데 ${mid(times).toFixed(1)} p95 ${mid(times, 0.95).toFixed(1)}ms, CPU ${((cpuMs() - c0) / done).toFixed(1)}ms/번, 코어 ${((cpuMs() - c0) / (s * 1000)).toFixed(2)}개, 루프 멈춤 p99 ${mid(rows.map((r) => r[1]!)).toFixed(1)} 최대 ${Math.max(...rows.map((r) => r[2]!)).toFixed(1)}ms, 20ms 넘게 초당 ${(rows.reduce((x, r) => x + r[3]!, 0) / s).toFixed(1)}번, RSS ${rssMb()}MB`);
  }
  for (const enc of ['identity', 'gzip']) {
    const peak = [rssMb()]; const t = setInterval(() => peak.push(rssMb()), 20);
    const socks = await Promise.all(Array.from({ length: 40 }, async () => { const s = connect(3002, 'localhost'); s.on('error', () => {}); s.pause(); s.write(raw(enc)); return s; }));
    await Bun.sleep(5000); const held = rssMb(); for (const s of socks) s.destroy(); await Bun.sleep(4000); clearInterval(t);
    console.log(`## [읽지 않는 40개] ${enc}: 처음 ${peak[0]} 최대 ${Math.max(...peak)} 5초 뒤 ${held} 끊고 4초 뒤 ${rssMb()}MB`);
  }
}
if (mode === 'stop') {
  const read = (enc: string, perSec: number) => new Promise<string>((ok) => {
    const s = connect(3002, 'localhost'); const got: Buffer[] = []; const t0 = performance.now(); let end = false;
    s.write(raw(enc)); s.on('error', (e) => ok(`오류 ${e.message}`)); s.on('end', () => (end = true));
    s.on('data', (d) => { got.push(d); s.pause(); setTimeout(() => s.resume(), (d.length / perSec) * 1000); });
    s.on('close', () => { const all = Buffer.concat(got); const i = all.indexOf('\r\n\r\n'); const head = all.subarray(0, i).toString(); const b = all.subarray(i + 4); const whole = /chunked/i.test(head) ? b.subarray(-5).toString('latin1') === '0\r\n\r\n' : b.length === Number(/content-length: (\d+)/i.exec(head)?.[1]); ok(`${head.split('\r\n')[0]} ${b.length}바이트 ${((performance.now() - t0) / 1000).toFixed(1)}초 ${whole ? '끝까지 받음' : '잘림'} end=${end}`); });
  });
  const pid = bffPid();
  const jobs = [['identity', 600_000], ['gzip', 130_000], ['identity', 60_000], ['gzip', 13_000]].map(([enc, r]) => read(enc as string, r as number).then((x) => console.log(`## [종료] ${enc} 초당 ${r}바이트: ${x}`)));
  await Bun.sleep(1000); process.kill(pid, 'SIGTERM'); const t = performance.now();
  await Promise.all(jobs); while (true) { try { process.kill(pid, 0); await Bun.sleep(50); } catch { break; } if (performance.now() - t > 40000) break; }
  console.log(`## [종료] SIGTERM 뒤 ${((performance.now() - t) / 1000).toFixed(1)}초에 끝남`, readFileSync('/tmp/bff.log', 'utf8').split('\n').filter((l) => /shutdown_completed|error/.test(l)).join(' ').slice(0, 400));
}
if (mode === 'early') {
  const pid = bffPid(); const enc = process.argv[3]!;
  const jobs = Array.from({ length: 8 }, () => fetch(url, { headers: { ...big.auth, 'accept-encoding': enc } }).then(async (r) => `${r.status} ${((await r.json()) as any).result.data.tasks.length}`, (e) => `실패 ${e.message}`));
  await Bun.sleep(60); process.kill(pid, 'SIGTERM');
  const got = await Promise.all(jobs.map((j) => j.catch((e) => `본문 실패 ${e.message}`))); await Bun.sleep(1500);
  console.log(`## [일찍 종료] ${enc}: ${got.join(' | ')} ${readFileSync('/tmp/bff.log', 'utf8').split('\n').filter((l) => /shutdown_|error/.test(l)).join(' ').slice(0, 400)}`);
}
process.exit(0);
