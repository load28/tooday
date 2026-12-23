import { spawn, execSync } from 'node:child_process';
const [web, api, scenario] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--remote-debugging-port=9222', `--user-data-dir=/tmp/chrome-${Date.now()}`,
  '--host-resolver-rules=MAP *.tooday.test 127.0.0.1', `--unsafely-treat-insecure-origin-as-secure=${web},${api}`, 'about:blank'], { stdio: 'ignore' });
let target;
for (let i = 0; i < 60 && !target; i++) {
  await sleep(250);
  target = await fetch('http://127.0.0.1:9222/json').then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => undefined);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });
let id = 0; const waits = new Map(); let requests = [];
ws.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.id) { waits.get(m.id)?.(m.result ?? m.error); waits.delete(m.id); }
  if (m.method === 'Network.responseReceived' && (m.params.response.url.startsWith(api) || m.params.type === 'Document')) requests.push(`${m.params.response.status} ${m.params.response.url.replace(/^https?:\/\/[^/]+/, m.params.type === 'Document' ? 'DOC' : '').split('?')[0]}`);
};
const cdp = (method, params = {}) => new Promise((r) => { waits.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const run = async (expression) => { const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); return r.result?.value ?? r.exceptionDetails?.exception?.description; };
await cdp('Network.enable'); await cdp('Page.enable');
const go = async (path, waitMs = 3000) => { requests = []; await cdp('Page.navigate', { url: web + path }); await sleep(waitMs); };
const report = async (label) => console.log(`${label}\n   주소=${await run('location.pathname')} 글=${JSON.stringify(String(await run('document.body.innerText.trim()')).replace(/\s+/g, ' ').slice(0, 110))}\n   요청=${requests.join(' | ')}`);
const docker = (cmd) => execSync(`docker ${cmd} ${process.env.REDIS_CONTAINER}`, { stdio: 'ignore' });
await go('/login');
await report('로그인 전 /login');
const email = `u${Date.now()}@tooday.app`;
console.log('가입', await run(`fetch(${JSON.stringify(api)} + '/trpc/auth.signup', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ${JSON.stringify(email)}, name: '하나', password: 'correct-horse-' + Date.now() }) }).then(r => r.status)`));
console.log('쿠키', JSON.stringify((await cdp('Network.getAllCookies')).cookies.map(({ name, domain }) => ({ name, domain }))));
if (scenario === 'open') {
  await go('/today'); await report('로그인 뒤 /today 새로 열기');
  await go('/today'); await report('한 번 더');
}
if (scenario === 'expired') {
  await go('/today'); await report('액세스가 살아 있을 때 /today');
  await sleep(5000);
  await go('/today'); await report('액세스만 만료된 뒤 /today 새로 열기');
  await sleep(4000); await report('4초 더 둔 뒤');
}
if (scenario.startsWith('outage')) {
  await go('/today'); await report('Redis 정상 /today');
  if (scenario === 'outage-expired') await sleep(5000);
  docker('pause');
  await go('/today', 9000); await report('Redis가 멈춘 채 /today 새로 열기');
  docker('unpause'); await sleep(3000); await report('Redis가 돌아온 뒤 그 화면 그대로');
  await go('/today', 5000); await report('Redis가 돌아온 뒤 다시 열기');
}
chrome.kill(); process.exit(0);
