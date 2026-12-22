import { spawnSync } from 'node:child_process';
import http from 'node:http';
const docker = (...a) => spawnSync('docker', a, { encoding: 'utf8' });
const get = async (path) => {
  const r = await fetch(`http://127.0.0.1:3100${path}`, { redirect: 'manual', headers: { cookie: 'sample=1' } });
  return { status: r.status, html: await r.text() };
};
const NEEDLES = ['fetch failed', 'ECONNREFUSED', 'BFF 응답을 읽지 못했습니다', 'TypeError', 'Something went wrong', 'Show Error', 'MARKMESSAGE', 'MARKTITLE', '스키마에 맞지 않습니다', 'Invalid '];
const show = async (label, paths) => {
  for (const path of paths) {
    const { status, html } = await get(path);
    console.log(`${label} ${path} ${status} len=${html.length} | ${NEEDLES.filter((n) => html.includes(n)).join(', ') || '-'}`);
    for (const n of ['fetch failed', 'BFF 응답을', 'MARKMESSAGE', 'MARKTITLE']) {
      const i = html.indexOf(n);
      if (i >= 0) console.log(`    ...${html.slice(Math.max(0, i - 60), i + 90).replace(/\n/g, ' ')}...`);
    }
  }
  const { stderr, stdout } = docker('logs', '--since', '3s', 'web1');
  console.log(`    log: ${(stdout + stderr).split('\n').filter((l) => /Error|QueryCollection|BFF/.test(l)).slice(0, 6).join(' / ')}`);
};
console.log(docker('run', '-d', '--name', 'web1', '--network', 'host', '-e', 'PORT=3100', '-e', 'HOST=0.0.0.0', '-e', 'BFF_PUBLIC_URL=https://api.example.com', '-e', 'BFF_INTERNAL_URL=http://127.0.0.1:4002', 'web').stderr);
for (let i = 0; i < 60; i += 1) { try { await fetch('http://127.0.0.1:3100/robots.txt'); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
const PATHS = ['/login', '/', '/today', '/projects', '/insights'];
await show('bff-down', PATHS);
const json = { 'content-type': 'application/json' };
let mode = 'trpc500';
const user = { id: '7f0c9d2e-6d8a-4d7a-9f50-0d5a5f0b1c11', email: 'a@example.com', name: 'Sample' };
http.createServer((q, r) => {
  const p = q.url.split('?')[0].replace('/trpc/', '');
  const send = (s, b) => { r.writeHead(s, json); r.end(JSON.stringify(b)); };
  const fail = () => send(500, { error: { message: `MARKMESSAGE ${p}`, code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, path: p } } });
  if (mode === 'trpc500') return fail();
  if (p === 'auth.getCurrentUser') return send(200, { result: { data: { user } } });
  if (mode === 'task500') return fail();
  if (p === 'task.snapshot') return send(200, { result: { data: { tasks: [{ id: 't1', projectId: null, title: 'MARKTITLE', date: 'x', startAt: '09:00', durationMin: 30, status: 'todo', version: 1 }], projects: [], cursor: 1 } } });
  return send(200, { result: { data: { projects: [] } } });
}).listen(4002, '127.0.0.1');
await new Promise((r) => setTimeout(r, 300));
await show('trpc500', PATHS);
mode = 'task500'; await show('task500', PATHS);
mode = 'wrong-row'; await show('wrong-row', PATHS);
process.exit(0);
