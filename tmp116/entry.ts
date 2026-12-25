import { startChrome, waitFor } from './chrome.ts';
const web = 'http://app.tooday.test:3000', api = 'http://api.tooday.test:3002';
const ok = (u: string) => waitFor(async () => { if (!(await fetch(u)).ok) throw new Error(u); });
const labels = process.argv.slice(2);
const ports = new Map(labels.map((l, i) => [l, 3101 + i]));
for (const [l, port] of ports) Bun.spawn(['node', `/tmp/out-${l}/server/index.mjs`], { env: { PATH: process.env.PATH!, PORT: String(port), NODE_ENV: 'production', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3002' }, stdout: 'ignore', stderr: 'inherit' });
Bun.serve({ port: 3002, hostname: '0.0.0.0', fetch: (r) => new Response(r.method === 'OPTIONS' ? null : JSON.stringify({ result: { data: { user: null } } }), { headers: { 'content-type': 'application/json', 'access-control-allow-origin': web, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'content-type,x-request-id,x-client,trpc-accept' } }) });
for (const port of ports.values()) await ok(`http://localhost:${port}/robots.txt`);
const html = await (await fetch(`http://localhost:${ports.get(labels[0]!)}/login`)).text();
if (labels[0] === 'main') console.log('## 문서\n' + html.replace(/<style[\s\S]*?<\/style>/g, '<style/>').slice(0, 6000) + '\n…\n' + html.slice(-2500));
let label = labels[0]!, docs = 0, fail: (path: string, doc: number) => 'no' | '404' | 'cut' = () => 'no', log: string[] = [];
Bun.serve({ port: 3000, hostname: '0.0.0.0', async fetch(req) {
  const u = new URL(req.url); if (u.pathname === '/login') docs++;
  const f = fail(u.pathname, docs); if (f !== 'no') { log.push(`${docs}:${u.pathname}`); if (f === '404') return new Response('no', { status: 404 }); throw new Error('cut'); }
  const res = await fetch(`http://localhost:${ports.get(label)}${u.pathname}${u.search}`, { headers: req.headers, redirect: 'manual' });
  const headers = new Headers(res.headers); headers.delete('content-encoding'); headers.delete('content-length');
  return new Response(res.body, { status: res.status, headers });
}, error: () => new Response('x', { status: 503 }) });
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const page = (await chrome.openPage()) as any; await page.send('Network.enable');
await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.seen=[];addEventListener('error',e=>seen.push('error '+(e.target===window?e.message:e.target.tagName+' '+(e.target.rel||e.target.type)+' '+(e.target.src||e.target.href||'inline'))),true);addEventListener('unhandledrejection',e=>seen.push('reject '+e.reason));` });
const TAKES = `(()=>{const i=document.querySelector('input[name="email"]');return !!i&&Object.keys(i).some(k=>k.startsWith('__reactProps'))})()`;
const entryOf = async (l: string) => { const h = await (await fetch(`http://localhost:${ports.get(l)}/login`)).text(); const js = [...new Set(h.match(/\/assets\/[\w.-]+\.js/g))], css = [...new Set(h.match(/\/assets\/[\w.-]+\.css/g))]; const main = h.match(/import\(["']([^"']+)["']\)/)?.[1] ?? h.match(/<script[^>]*src="([^"]+)"/)?.[1] ?? js[0]!; return { js, css, main }; };
for (const l of labels) {
  label = l; const { js, css, main } = await entryOf(l); console.log(`## ${l}: js ${js.length} css ${css.length} 진입 ${main}`);
  const dep = js.find((f) => f !== main);
  const cases: [string, typeof fail][] = [
    ['그대로', () => 'no'],
    ['진입이 첫 문서에서만 404', (p, d) => (p === main && d === 1 ? '404' : 'no')],
    ['모든 파일이 첫 문서에서만 404', (p, d) => (p.startsWith('/assets/') && d === 1 ? '404' : 'no')],
    ['진입의 의존이 첫 문서에서만 404', (p, d) => (p === dep && d === 1 ? '404' : 'no')],
    ['진입이 늘 404', (p) => (p === main ? '404' : 'no')],
    ['진입이 첫 문서에서만 503', (p, d) => (p === main && d === 1 ? 'cut' : 'no')],
    ['스타일만 첫 문서에서 404', (p, d) => (p.endsWith('.css') && d === 1 ? '404' : 'no')],
  ];
  for (const [name, f] of cases) {
    const got: string[] = [];
    for (let i = 0; i < 5; i++) {
      await page.open('about:blank'); await page.send('Network.clearBrowserCache'); await page.evaluate('0');
      docs = 0; log = []; fail = f; await page.send("Page.navigate", { url: `${web}/login` }); await page.evaluate('0').catch(() => {});
      let took = false; for (const end = Date.now() + 2500; !took && Date.now() < end; ) { took = await page.evaluate(TAKES).catch(() => false); if (!took) await Bun.sleep(30); }
      if (!i) console.log(`   ${name}: ${JSON.stringify(await page.evaluate('window.seen').catch(() => null))} 실패 ${log.join(' ').slice(0, 300)}`);
      got.push(`${took ? '입력' : '멈춤'}/${docs}`); await page.evaluate('sessionStorage.clear()').catch(() => {});
    }
    console.log(`## ${l} · ${name}: ${got.join(' ')}`);
  }
}
await chrome.close(); process.exit(0);
