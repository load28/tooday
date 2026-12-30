import { startChrome } from '../scripts/chrome.ts';
const html = (body: string) => new Response(`<!doctype html><title>x</title>${body}`, { headers: { 'content-type': 'text/html', 'cache-control': 'no-store' } });
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === '/last') return html('<p>last</p>');
    if (pathname === '/plain') return html('<p>plain</p>');
    if (pathname === '/replace') return html("<script>location.replace('/last')</script>");
    if (pathname === '/reload') return html("<script>if (performance.getEntriesByType('navigation')[0].type !== 'reload') location.reload()</script><p>reloaded</p>");
    if (pathname === '/afterload') return html("<script>addEventListener('load', () => location.replace('/last'))</script>");
    if (pathname === '/import') return html("<script>import('/none.js').catch(() => location.replace('/last'))</script>");
    if (pathname === '/204') return new Response(null, { status: 204 });
    return new Response('no', { status: 404 });
  },
});
const base = `http://localhost:${server.port}`;
const chrome = startChrome({ origins: [], hostsOnThisMachine: '*.tooday.test' });
const page = await chrome.openPage();
const n = Number(process.argv[2]);
for (const path of ['/plain', '/replace', '/reload', '/afterload', '/import']) {
  let failed = 0, wrong = 0;
  for (let i = 0; i < n; i += 1) {
    await page.open(`${base}/plain?${i}`).catch(() => {});
    try {
      await page.open(`${base}${path}`);
      const at = await page.evaluate('location.pathname + location.search').catch((e) => String(e));
      if (at !== path && at !== '/last') { wrong += 1; if (wrong < 4) console.log('  at', at); }
    } catch (error) { failed += 1; if (failed === 1) console.log('  ', String(error)); }
  }
  console.log(process.argv[3], path, `failed ${failed}/${n}`, `wrong ${wrong}`);
}
console.log(process.argv[3], '204', await page.open(`${base}/204`).then(() => 'opened', String));
await page.open(`${base}/plain`);
console.log(process.argv[3], 'hash', await page.open(`${base}/plain#a`).then(() => 'opened', String));
await chrome.close();
server.stop(true);
process.exit(0);
