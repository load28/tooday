import { startChrome, waitFor } from '../scripts/chrome.ts';
const web = 'http://app.tooday.test:3000', api = 'http://api.tooday.test:3002';
const browser = process.argv[2]!, labels = process.argv.slice(3), N = 5;
const ok = (u: string) => waitFor(async () => { if (!(await fetch(u)).ok) throw new Error(u); });
const ports = new Map(labels.map((l, i) => [l, 3101 + i]));
for (const [l, port] of ports) Bun.spawn(['node', `/tmp/out-${l}/server/index.mjs`], { env: { PATH: process.env.PATH!, PORT: String(port), NODE_ENV: 'production', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3002' }, stdout: 'ignore', stderr: 'inherit' });
Bun.serve({ port: 3002, hostname: '0.0.0.0', fetch: (r) => new Response(r.method === 'OPTIONS' ? null : JSON.stringify({ result: { data: { user: null } } }), { headers: { 'content-type': 'application/json', 'access-control-allow-origin': web, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'content-type,x-request-id,x-client,trpc-accept' } }) });
for (const port of ports.values()) await ok(`http://localhost:${port}/robots.txt`);
type Fail = 'later' | 'late' | 'slow' | 'no' | '404' | '503' | 'hang';
let label = labels[0]!, docs: string[] = [], times: number[] = [], storage = '', fail: (path: string, doc: number) => Fail = () => 'no';
Bun.serve({ port: 3000, hostname: '0.0.0.0', idleTimeout: 60, async fetch(req) {
  const u = new URL(req.url); if (u.pathname === '/login' || u.pathname === '/signup') { docs.push(u.pathname); times.push(Date.now()); }
  const f = fail(u.pathname, docs.length);
  if (f === 'hang') { await Bun.sleep(4000); return new Response('', { status: 504 }); }
  if (f === 'later') await Bun.sleep(2000);
  if (f === 'late') { await Bun.sleep(700); return new Response('no', { status: 404 }); }
  if (f === 'slow') await Bun.sleep(2500);
  if (f !== 'no' && f !== 'slow' && f !== 'later') return new Response('no', { status: Number(f) });
  const res = await fetch(`http://localhost:${ports.get(label)}${u.pathname}${u.search}`, { headers: req.headers, redirect: 'manual' });
  const headers = new Headers(res.headers); headers.delete('content-encoding'); headers.delete('content-length'); headers.set('cache-control', 'no-store');
  if (storage && res.headers.get('content-type')?.includes('text/html')) return new Response((await res.text()).replace(/<script nonce="[^"]*"[^>]*>/, (tag) => tag + storage), { status: res.status, headers });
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
  page.go('about:blank'); await until(`location.href==='about:blank'`, 3000); docs = []; times = []; fail = f; page.go(`${web}/login?n=${n++}`);
}
for (const l of labels) {
  label = l;
  const html = await (await fetch(`http://localhost:${ports.get(l)}/login`)).text();
  const main = html.match(/<script[^>]*src="([^"]+)"/)![1]!;
  const missing = await fetch(`http://localhost:${ports.get(l)}/assets/index-missing.js`);
  console.log(`## ${l} entry ${main} missing-file ${missing.status} cache=${missing.headers.get('cache-control')} html=${html.length}`);
  await fresh((p) => (p === main ? '404' : 'no')); await until(`document.readyState==='complete'`, 3000);
  console.log(`## ${browser} ${l} | nonce read: ${JSON.stringify(await page.run(`[...document.querySelectorAll('script')].map(s=>[s.src?'entry':'inline',s.nonce.length,(s.getAttribute('nonce')||'').length].join())`))}`);

  const link = `document.querySelector('a[href*="signup"]').click()`;
  const rest = (p: string) => p !== main && /\.(js|woff2)$/.test(p);
  const seen = () => docs.map((d, k) => `${d}@${((times[k]! - times[0]!) / 1000).toFixed(1)}`).join('>');
  const broken: typeof fail = (p, d) => (d === 1 && p === main ? '404' : d === 1 && rest(p) ? 'later' : 'no');
  const acts: [string, string, typeof fail][] = [
    ['after 404, rest pending: wait', '0', broken],
    ['after 404, rest pending: link', link, broken],
    ['after 404, rest pending: link to slow page', link, (p, d) => (p === '/signup' ? 'slow' : broken(p, d))],
    ['after 404, rest pending: stop', 'window.stop()', broken],
  ];
  for (const [name, act, f] of acts) {
    const got: string[] = [];
    for (let i = 0; i < N; i++) {
      await fresh(f); await until(`!!document.querySelector('a[href*="signup"]')`, 3000); await Bun.sleep(700);
      const state = await page.run(`(()=>{const s=document.readyState;${act};return s})()`).catch((e) => e.message); await Bun.sleep(4500);
      got.push(`${state} ${seen()}`);
    }
    console.log(`## ${browser} ${l} | ${name}: ${got.join(' ; ')}`);
  }
  for (const [name, code] of [['denied', "Object.defineProperty(window,'sessionStorage',{get(){throw new DOMException('denied','SecurityError')}});"], ['full', "Storage.prototype.setItem=()=>{throw new DOMException('full','QuotaExceededError')};"], ['null', "Object.defineProperty(window,'sessionStorage',{value:null});"]] as const) {
    storage = code; const got: string[] = [];
    for (let i = 0; i < 3; i++) { await fresh((p) => (p === main ? '404' : 'no')); await Bun.sleep(2500); got.push(seen()); }
    console.log(`## ${browser} ${l} | storage ${name}, entry 404 always: ${got.join(' ; ')}`); storage = '';
  }
  {
    const got: string[] = [];
    for (let i = 0; i < 3; i++) {
      await fresh((p) => (p === main ? '404' : 'no')); await Bun.sleep(2000); const before = seen();
      page.go('about:blank'); await until(`location.href==='about:blank'`, 3000); await page.run('(()=>{setTimeout(()=>history.back());return 1})()'); await Bun.sleep(3000);
      got.push(`${before} back ${seen()}`);
    }
    console.log(`## ${browser} ${l} | back to a stuck page: ${got.join(' ; ')}`);
  }
  for (const [name, f] of [
    ['entry 404 on doc 1, chunk 404 on doc 2', (p, d) => ((p === main && d === 1) || (p.includes('/assets/form-') && d === 2) ? '404' : 'no')],
    ['chunk 404 on doc 1, entry 404 on doc 2', (p, d) => ((p === main && d === 2) || (p.includes('/assets/form-') && d === 1) ? '404' : 'no')],
    ['entry and chunk 404 always', (p) => (p === main || p.includes('/assets/form-') ? '404' : 'no')],
    ['chunk 404 always', (p) => (p.includes('/assets/form-') ? '404' : 'no')],
  ] as [string, typeof fail][]) {
    const got: string[] = [];
    for (let i = 0; i < 3; i++) { await fresh(f); const took = await until(TAKES, 3500); got.push(`${took ? 'input' : 'stuck'} ${seen()}`); }
    console.log(`## ${browser} ${l} | ${name}: ${got.join(' ; ')}`);
  }
}
process.exit(0);
