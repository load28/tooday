import { startChrome } from '../scripts/chrome.ts';
const mode = process.argv[2]; const n = Number(process.argv[3]);
const html = (body: string, status = 200) => new Response(`<!doctype html><meta charset=utf-8>${body}`, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
const handler = async (request: Request) => {
  const { pathname } = new URL(request.url);
  if (pathname === '/204') return new Response(null, { status: 204 });
  if (pathname === '/500') return html('<p>500</p>', 500);
  if (pathname === '/download') return new Response('x', { headers: { 'content-disposition': 'attachment; filename=x.txt' } });
  if (pathname === '/slow') { await Bun.sleep(700); return html('<p>slow</p>'); }
  if (pathname === '/to-204') return html("<p>to-204</p><script>location.replace('/204')</script>");
  if (pathname === '/to-refused') return html("<p>to-refused</p><script>location.replace('http://localhost:1/')</script>");
  if (pathname === '/replace') return html("<script>location.replace('/last')</script>");
  if (pathname === '/frames') return html("<iframe src='/child'></iframe>");
  if (pathname === '/busy') return html("<p>busy</p><script>setInterval(() => { const end = performance.now() + 400; while (performance.now() < end); }, 0)</script>");
  if (pathname === '/unload') return html("<p>unload</p><script>addEventListener('pagehide', () => { const end = performance.now() + 400; while (performance.now() < end); })</script>");
  return html(`<p>${pathname}</p>`);
};
const server = Bun.serve({ port: 0, fetch: handler });
const base = `http://localhost:${server.port}`;
const other = `http://127.0.0.1:${server.port}`;
const chrome = startChrome({ origins: [], hostsOnThisMachine: '*.tooday.test' });
const page = await chrome.openPage();
const at = () => page.evaluate('location.href').then(String, (e) => `read error: ${String(e).slice(0, 60)}`);
const tried = (address: string) => page.open(address).then(() => 'opened', (e) => `REJECT ${String(e).replace(/localhost:\d+|127.0.0.1:\d+/, 'HOST')}`);
const say = (...rest: unknown[]) => console.log('PROBE', mode, ...rest);

for (const target of ['/204', '/500', '/download', '/frames', '/to-204', '/to-refused', '/replace', '/plain']) {
  await page.open(`${base}/start?${target}`);
  const result = await tried(`${base}${target}`);
  await Bun.sleep(300);
  say('outcome', target, '|', result, '|', (await at()).replace(base, ''));
}
await page.open(`${base}/start`);
say('outcome refused |', await tried('http://localhost:1/'), '|', (await at()).replace(base, ''));
await page.open(`${base}/plain`);
await page.evaluate('window.stays = 1');
const hash = await tried(`${base}/plain#a`);
say('outcome hash |', hash, '| same document kept:', await page.evaluate('window.stays === 1'));

for (const [from, to] of [['/start', `${base}/plain`], ['/busy', `${base}/plain`], ['/busy', `${other}/plain`], ['/unload', `${base}/plain`], ['/unload', `${other}/plain`], ['/start', `${base}/slow`], ['/busy', 'about:blank'], ['/unload', 'about:blank']] as const) {
  const seen: Record<string, number> = {};
  const times = from === '/start' ? n : Math.ceil(n / 4);
  for (let i = 0; i < times; i += 1) {
    await page.open(`${base}${from}?${i}`).catch(() => {});
    await Bun.sleep(from === '/busy' ? 30 : 0);
    const result = await tried(to);
    const now = result === 'opened' ? await at() : result;
    const kind = now === to ? 'new document' : now.includes(from) ? 'OLD DOCUMENT' : now;
    seen[kind] = (seen[kind] ?? 0) + 1;
  }
  say('read right after open', from, '->', to.replace(base, 'same').replace(other, 'cross'), JSON.stringify(seen));
}
await chrome.close(); server.stop(true); process.exit(0);
