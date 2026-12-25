import { mkdtempSync } from 'node:fs';
const [browser, zone] = process.argv.slice(2) as [string, string];
const built = await Bun.build({ entrypoints: ['tmp367/page.ts'], target: 'browser' });
const js = await built.outputs[0]!.text();
const { promise, resolve } = Promise.withResolvers<string>();
const server = Bun.serve({ port: 0, async fetch(req) {
  const { pathname } = new URL(req.url);
  if (pathname === '/done') { resolve(await req.text()); return new Response('ok'); }
  if (pathname === '/page.js') return new Response(js, { headers: { 'content-type': 'text/javascript; charset=utf-8' } });
  return new Response('<!doctype html><meta charset=utf-8><script type=module src=/page.js></script>', { headers: { 'content-type': 'text/html' } });
} });
const profile = mkdtempSync('/tmp/p-');
const args = browser === 'firefox' ? ['firefox', '--headless', '--no-remote', '--profile', profile] : ['google-chrome', '--headless=new', '--no-sandbox', `--user-data-dir=${profile}`];
const child = Bun.spawn([...args, `http://127.0.0.1:${server.port}/`], { env: { ...process.env, TZ: zone, HOME: '/tmp' }, stdout: 'ignore', stderr: 'ignore' });
console.log('##', browser, zone, await Promise.race([promise, Bun.sleep(90_000).then(() => '답 없음')]));
child.kill(); process.exit(0);
