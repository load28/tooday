import { spawn } from 'node:child_process';
import http from 'node:http';
const USER = { id: '7f0c9d2e-6d8a-4d7a-9f50-0d5a5f0b1c11', email: 'markemail@example.com', name: 'MARKNAME' };
const TASK = { id: 'c0a8012e-0000-4000-8000-000000000001', projectId: null, title: 'MARKTITLE', date: '2026-12-22', startAt: '09:00', durationMin: 30, status: 'todo', version: 1 };
const PROJECT = { id: 'MARKPROJECTID', name: 'MARKPROJECTNAME', color: 'blue' };
const fake = http.createServer((req, res) => {
  const data = req.url.startsWith('/trpc/auth.getCurrentUser') ? { user: USER } : req.url.startsWith('/trpc/task.snapshot') ? { tasks: [TASK, TASK], projects: [PROJECT, PROJECT], cursor: 1 } : { projects: [] };
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ result: { data } }));
});
await new Promise((r) => fake.listen(4002, '127.0.0.1', r));
const web = spawn('node', ['apps/web/.output/server/index.mjs'], { env: { ...process.env, NODE_ENV: 'production', PORT: '3100', BFF_INTERNAL_URL: 'http://127.0.0.1:4002', BFF_PUBLIC_URL: 'https://api.example.com' } });
let log = '';
web.stdout.on('data', (c) => { log += c; });
web.stderr.on('data', (c) => { log += c; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(4000);
for (const path of ['/p-plain', '/p-getter', '/p-stackbig', '/p-stackloop', '/p-namebig', '/p-lines', '/p-search?tab=MARKQUERY', '/p-response', '/p-stackarray', '/p-causeget', '/p-searchsafe?tab=MARKQUERY', '/today', '/projects', `/tasks/${TASK.id}`]) {
  const from = log.length;
  const res = await fetch(`http://127.0.0.1:3100${path}`, { headers: { accept: 'text/html' }, redirect: 'manual' });
  const body = await res.text();
  await sleep(300);
  const got = log.slice(from);
  const lines = got.split('\n').filter((l) => l.includes('ssr_route_failed'));
  console.log(`\n${path} -> ${res.status} ${res.headers.get('content-type')} lines=${lines.length} bodyMark=${/MARK[A-Z]+/.exec(body)?.[0]}`);
  for (const l of lines) { const { stack, ...rest } = JSON.parse(l); console.log('  ', JSON.stringify(rest), 'length', l.length); }
  if (lines.length === 0) console.log(got.split('\n').slice(0, 4).map((l) => `   | ${l.slice(0, 200)}`).join('\n'));
}
web.kill();
fake.close();
process.exit(0);
