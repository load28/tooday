import { mkdtempSync } from 'node:fs';
await Bun.write('tmp381/entry.ts', "import { odd } from './page.ts'; void fetch('/done', { method: 'POST', body: odd().join('\\n') });");
const built = await Bun.build({ entrypoints: ['tmp381/entry.ts'], target: 'browser' });
const js = await built.outputs[0]!.text();
for (const b of ['firefox', 'chrome']) {
  const { promise, resolve } = Promise.withResolvers<string>();
  const server = Bun.serve({ port: 0, async fetch(q) { const p = new URL(q.url).pathname; if (p === '/done') { resolve(await q.text()); return new Response('ok'); } if (p === '/p.js') return new Response(js, { headers: { 'content-type': 'text/javascript; charset=utf-8' } }); return new Response('<!doctype html><meta charset=utf-8><script type=module src=/p.js></script>', { headers: { 'content-type': 'text/html' } }); } });
  const dir = mkdtempSync('/tmp/p-');
  const a = b === 'firefox' ? ['firefox', '--headless', '--no-remote', '--profile', dir] : ['google-chrome', '--headless=new', '--no-sandbox', `--user-data-dir=${dir}`];
  const c = Bun.spawn([...a, `http://127.0.0.1:${server.port}/`], { env: { ...process.env, TZ: 'Asia/Seoul', HOME: '/tmp' }, stdout: 'ignore', stderr: 'ignore' });
  for (const r of (await Promise.race([promise, Bun.sleep(60_000).then(() => '답 없음')])).split('\n')) console.log('##', b, r);
  c.kill(); void server.stop(true);
}
process.exit(0);
