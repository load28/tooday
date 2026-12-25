import { startChrome, waitFor } from '../scripts/chrome.ts';
const web = 'http://app.tooday.test:3000', api = 'http://api.tooday.test:3002';
const browser = process.argv[2]!, labels = process.argv.slice(3), N = 5;
const ok = (u: string) => waitFor(async () => { if (!(await fetch(u)).ok) throw new Error(u); });
const ports = new Map(labels.map((l, i) => [l, 3101 + i]));
for (const [l, port] of ports) Bun.spawn(['node', `/tmp/out-${l}/server/index.mjs`], { env: { PATH: process.env.PATH!, PORT: String(port), NODE_ENV: 'production', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3002' }, stdout: 'ignore', stderr: 'inherit' });
Bun.serve({ port: 3002, hostname: '0.0.0.0', fetch: (r) => new Response(r.method === 'OPTIONS' ? null : JSON.stringify({ result: { data: { user: null } } }), { headers: { 'content-type': 'application/json', 'access-control-allow-origin': web, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'content-type,x-request-id,x-client,trpc-accept' } }) });
for (const port of ports.values()) await ok(`http://localhost:${port}/robots.txt`);
type Fail = 'late' | 'slow' | 'no' | '404' | '503' | 'hang';
let label = labels[0]!, docs: string[] = [], fail: (path: string, doc: number) => Fail = () => 'no';
Bun.serve({ port: 3000, hostname: '0.0.0.0', idleTimeout: 60, async fetch(req) {
  const u = new URL(req.url); if (u.pathname === '/login' || u.pathname === '/signup') docs.push(u.pathname);
  const f = fail(u.pathname, docs.length);
  if (f === 'hang') { await Bun.sleep(4000); return new Response('', { status: 504 }); }
  if (f === 'late') { await Bun.sleep(700); return new Response('no', { status: 404 }); }
  if (f === 'slow') await Bun.sleep(1500);
  if (f !== 'no' && f !== 'slow') return new Response('no', { status: Number(f) });
  const res = await fetch(`http://localhost:${ports.get(label)}${u.pathname}${u.search}`, { headers: req.headers, redirect: 'manual' });
  const headers = new Headers(res.headers); headers.delete('content-encoding'); headers.delete('content-length'); headers.set('cache-control', 'no-store');
  return new Response(res.body, { status: res.status, headers });
} });
async function chromePage() {
  const page = await startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' }).openPage();
  return { go: (u: string) => void page.open(u).catch(() => {}), run: (e: string) => page.evaluate(e) };
}
async function firefoxPage() {
  Bun.spawn(['geckodriver', '--port', '4444'], { stdout: 'ignore', stderr: 'ignore' });
  const call = async (path: string, body?: object) => { const r = await fetch(`http://127.0.0.1:4444${path}`, body ? { method: 'POST', body: JSON.stringify(body) } : {}); const { value } = (await r.json()) as any; if (!r.ok) throw new Error(JSON.stringify(value).slice(0, 300)); return value; };
  await waitFor(async () => { if (!(await call('/status')).ready) throw new Error('gecko'); });
  const s = await call('/session', { capabilities: { alwaysMatch: { pageLoadStrategy: 'none', 'moz:firefoxOptions': { args: ['-headless'], prefs: { 'network.dns.localDomains': 'app.tooday.test,api.tooday.test', 'dom.securecontext.allowlist': 'app.tooday.test,api.tooday.test' } } } } });
  console.log('## firefox', s.capabilities.browserVersion);
  const at = `/session/${s.sessionId}`;
  return { go: (u: string) => void call(`${at}/url`, { url: u }).catch((e) => console.log('go', e.message)), run: (e: string) => call(`${at}/execute/sync`, { script: `return (${e})`, args: [] }) };
}
const page = browser === 'chrome' ? await chromePage() : await firefoxPage();
const TAKES = `(()=>{const i=document.querySelector('input[name="email"]');return !!i&&Object.keys(i).some(k=>k.startsWith('__reactProps'))})()`;
const until = async (e: string, ms: number) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(30)) if (await page.run(e).catch(() => false)) return true; return false; };
let n = 0;
async function fresh(f: typeof fail) {
  fail = () => 'no'; await page.run(`(()=>{try{sessionStorage.clear()}catch{} return 1})()`).catch(() => {});
  page.go('about:blank'); await until(`location.href==='about:blank'`, 3000); docs = []; fail = f; page.go(`${web}/login?n=${n++}`);
}
for (const l of labels) {
  label = l;
  const html = await (await fetch(`http://localhost:${ports.get(l)}/login`)).text();
  const main = html.match(/<script[^>]*src="([^"]+)"/)![1]!;
  const missing = await fetch(`http://localhost:${ports.get(l)}/assets/index-missing.js`);
  console.log(`## ${l} entry ${main} missing-file ${missing.status} cache=${missing.headers.get('cache-control')} html=${html.length}`);
  await fresh((p) => (p === main ? '404' : 'no')); await until(`document.readyState==='complete'`, 3000);
  console.log(`## ${browser} ${l} | nonce read: ${JSON.stringify(await page.run(`[...document.querySelectorAll('script')].map(s=>[s.src?'entry':'inline',s.nonce.length,(s.getAttribute('nonce')||'').length].join())`))}`);
  const cases: [string, typeof fail][] = [
    ['as-is', () => 'no'],
    ['entry 404 after 700ms first', (p, d) => (p === main && d === 1 ? 'late' : 'no')],
    ['entry 404 first', (p, d) => (p === main && d === 1 ? '404' : 'no')],
    ['all files 404 first', (p, d) => (p.startsWith('/assets/') && d === 1 ? '404' : 'no')],
    ['entry 503 first', (p, d) => (p === main && d === 1 ? '503' : 'no')],
    ['chunk 404 first', (p, d) => (p.includes('/assets/form-') && d === 1 ? '404' : 'no')],
    ['css 404 first', (p, d) => (p.endsWith('.css') && d === 1 ? '404' : 'no')],
    ['entry 404 always', (p) => (p === main ? '404' : 'no')],
  ];
  for (const [name, f] of cases) {
    const got: string[] = [];
    for (let i = 0; i < N; i++) { await fresh(f); const took = await until(TAKES, 2500); if (name.endsWith('always')) await Bun.sleep(500); got.push(`${took ? 'input' : 'stuck'}/${docs.length}`); }
    console.log(`## ${browser} ${l} | ${name}: ${got.join(' ')}`);
  }
  for (const [name, src, nonce, early] of [['late no-nonce', 'https://nowhere.invalid/x.js', "''", false], ['late page-nonce', '/assets/none.js', "document.querySelector('script').nonce", false], ['no-nonce before load', '/assets/none.js', "''", true]] as const) {
    const got: string[] = [];
    for (let i = 0; i < N; i++) {
      await fresh((p) => (early && p === main ? 'slow' : 'no')); await until(early ? `!!document.querySelector('input[name="email"]')` : TAKES + `&&document.readyState==='complete'`, 4000);
      await page.run(`(()=>{document.querySelector('input[name="email"]').value='typed';window.heard=[document.readyState];const s=document.createElement('script');s.src='${src}';s.nonce=${nonce};s.onerror=()=>heard.push('error');document.head.append(s);return 1})()`);
      await Bun.sleep(early ? 2500 : 1000); got.push(`${await page.run(`(window.heard||[]).join()`)}/${docs.length}`);
    }
    console.log(`## ${browser} ${l} | ${name} script fails: ${got.join(' ')}`);
  }
  const link = `document.querySelector('a[href*="signup"]').click()`;
  const leaving: [string, string, typeof fail][] = [
    ['link, entry pending', link, (p, d) => (p === main && d === 1 ? 'hang' : 'no')],
    ['link to slow page, entry pending', link, (p, d) => (p === main && d === 1 ? 'hang' : p === '/signup' ? 'slow' : 'no')],
    ['link to slow page, entry 404 meanwhile', link, (p, d) => (p === main && d === 1 ? 'late' : p === '/signup' ? 'slow' : 'no')],
    ['stop, entry pending', 'window.stop()', (p, d) => (p === main && d === 1 ? 'hang' : 'no')],
  ];
  for (const [name, act, f] of leaving) {
    const got: string[] = [];
    for (let i = 0; i < N; i++) {
      await fresh(f); await until(`!!document.querySelector('a[href*="signup"]')`, 3000);
      await page.run(`(()=>{${act};return 1})()`).catch((e) => got.push(e.message)); await Bun.sleep(3000);
      got.push(docs.join('>'));
    }
    console.log(`## ${browser} ${l} | ${name}: ${got.join(' ; ')}`);
  }
}
process.exit(0);
