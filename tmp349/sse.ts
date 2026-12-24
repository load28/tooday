import { execSync } from 'node:child_process';
const [label = '', web = '', api = '', stopSec = '10', users = '10', how = 'pause'] = process.argv.slice(2);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
Bun.spawn(['google-chrome', '--headless=new', '--no-sandbox', '--remote-debugging-port=9333', '--user-data-dir=/tmp/chr', '--host-resolver-rules=MAP *.tooday.test 127.0.0.1', `--unsafely-treat-insecure-origin-as-secure=${web},${api}`, '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', 'about:blank'], { stdout: 'ignore', stderr: 'ignore' });
let version: any; for (let i = 0; i < 300 && !version; i++) { version = await fetch('http://127.0.0.1:9333/json/version').then((r) => r.json(), () => null); if (!version) await sleep(200); }
function link(url: string, onEvent: (m: any) => void = () => {}) {
  const ws = new WebSocket(url); let id = 0; const waits = new Map<number, (v: any) => void>();
  ws.onmessage = ({ data }) => { const m = JSON.parse(String(data)); if (m.id) { waits.get(m.id)?.(m.result ?? m.error); waits.delete(m.id); } else onEvent(m); };
  const open = new Promise((r) => { ws.onopen = r; });
  return async (method: string, params = {}): Promise<any> => { await open; return new Promise((r) => { waits.set(++id, r); ws.send(JSON.stringify({ id, method, params })); }); };
}
const browser = link(version.webSocketDebuggerUrl);
type Hit = { at: number; what: string };
const people = await Promise.all(Array.from({ length: Number(users) }, async (_, i) => {
  const { browserContextId } = await browser('Target.createBrowserContext');
  const { targetId } = await browser('Target.createTarget', { url: 'about:blank', browserContextId, newWindow: true });
  const hits: Hit[] = []; const urls = new Map<string, string>();
  const cdp = link(`ws://127.0.0.1:9333/devtools/page/${targetId}`, (m) => {
    const p = m.params; const at = performance.now();
    if (m.method === 'Network.requestWillBeSent' && p.request.method !== 'OPTIONS') { urls.set(p.requestId, p.request.url); if (p.request.url.includes('/sync/events')) hits.push({ at, what: 'SSE' }); else if (p.request.url.includes('auth.refresh')) hits.push({ at, what: '갱신' }); else if (p.request.url.includes('/trpc/')) hits.push({ at, what: 'trpc' }); }
    if (m.method === 'Network.responseReceived' && /sync\/events|auth.refresh/.test(p.response.url)) hits.push({ at, what: `답 ${p.response.url.includes('refresh') ? '갱신' : 'SSE'} ${p.response.status}` });
    if (m.method === 'Network.responseReceived' && p.response.status >= 500) hits.push({ at, what: '5xx' });
    if (m.method === 'Network.responseReceived' && /task.changes/.test(p.response.url) && p.response.status === 200) hits.push({ at, what: '델타' });
    if (m.method === 'Network.eventSourceMessageReceived' && p.eventName === 'change') hits.push({ at, what: 'change' });
  });
  await cdp('Network.enable'); await cdp('Page.enable'); await cdp('Runtime.enable');
  await cdp('Page.navigate', { url: `${web}/login` }); await sleep(3000);
  const run = async (expression: string) => (await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;
  const status = await run(`fetch('${api}/trpc/auth.signup', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 's${Date.now()}x${i}@tooday.app', name: '하나', password: 'correct-horse-${Date.now()}', signupKey: crypto.randomUUID() }) }).then((r) => r.status)`);
  if (status !== 200) console.log('## 가입 실패', status);
  await sleep((i / Number(users)) * 25_000); await cdp('Page.navigate', { url: `${web}/today` });
  return { hits, run };
}));
for (let i = 0; i < 60 && !people.every(({ hits }) => hits.some(({ what }) => what === 'change')); i++) await sleep(500);
console.log(`## [${label}] 붙은 사람 ${people.filter(({ hits }) => hits.some(({ what }) => what === 'change')).length}/${users}`);
await sleep(2000);
const redis = execSync('docker ps -q --filter publish=6379').toString().trim();
const from = performance.now(); execSync(`docker pause ${redis}`); await sleep(Number(stopSec) * 1000); execSync(`docker unpause ${redis}`); const back = performance.now();
const cutBefore = people.map(({ hits }) => hits.some(({ at, what }) => at > from && what === 'SSE'));
const saved = await Promise.all(people.map(async ({ run }, i) => {
  if (how !== 'pause') return null;
  const input = { id: crypto.randomUUID(), title: `놓친변경${i}`, projectId: null, date: new Date().toISOString().slice(0, 10), startAt: '23:00', durationMin: 30 };
  for (let n = 0; n < 40; n++) { const status = await run(`fetch('${api}/trpc/task.create', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(input)}) }).then((r) => r.status, () => 0)`); if (status === 200) return performance.now(); await sleep(500); }
  return null;
}));
const shown: (number | null)[] = people.map(() => null);
const watching = (async () => { for (const end = performance.now() + 70_000; performance.now() < end; await sleep(300)) await Promise.all(people.map(async ({ run }, i) => { if (saved[i] && shown[i] === null && (await run(`document.body.innerText.includes('놓친변경${i}')`))) shown[i] = performance.now(); })); })();
const closed = people.map(({ hits }) => { const later = hits.filter(({ at, what }) => at > from && what === 'SSE'); return later.length > 0; });
await sleep(75_000); await watching;
const count = (what: string, a: number, b: number) => people.reduce((n, { hits }) => n + hits.filter((h) => h.what === what && h.at > a && h.at <= b).length, 0);
const paths = await Promise.all(people.map(({ run }) => run('location.pathname')));
const again = people.map(({ hits }) => { const redo = hits.filter(({ at, what }) => what === 'SSE' && at > from); if (!redo.length) return null; const ok = hits.find(({ at, what }) => what === 'change' && at > Math.max(back, (redo[0] as Hit).at)); return ok ? (ok.at - back) / 1000 : Infinity; }).filter((x) => x !== null).sort((a, b) => a - b);
const during: Record<string, number> = {}; for (const { hits } of people) for (const h of hits) if (h.at > from && h.at <= back && h.what.startsWith('답')) during[h.what] = (during[h.what] ?? 0) + 1;
const first5xx = Math.min(...people.flatMap(({ hits }) => hits.filter((h) => h.at > from && h.what === '5xx').map((h) => (h.at - from) / 1000)));
console.log(`## [${label}] 멈춘 동안의 답 ${JSON.stringify(during)} | 첫 5xx ${first5xx.toFixed(1)}초`);
const answers: Record<string, number> = {}; for (const { hits } of people) for (const h of hits) if (h.at > from && h.what.startsWith('답')) answers[h.what] = (answers[h.what] ?? 0) + 1;
console.log(`## [${label}] ${stopSec}초 멈춤, ${users}명(멈춘 동안 끊긴 사람 ${closed.filter(Boolean).length}) | 멈춘 동안 SSE ${count('SSE', from, back)} 갱신 ${count('갱신', from, back)} trpc ${count('trpc', from, back)} 5xx ${count('5xx', from, back)} 신호 ${count('change', from + 1000, back)} | 돌아온 뒤 SSE ${count('SSE', back, Infinity)} 갱신 ${count('갱신', back, Infinity)} | 답 ${JSON.stringify(answers)}`);
console.log(`## [${label}] 돌아온 뒤 다시 붙기까지(초) ${again.map((x) => x.toFixed(1)).join(' ')}`);
const one = people.find(({ hits }) => hits.some((h) => h.at > from && h.what === 'SSE')); console.log(`## [${label}] 한 사람: ${one?.hits.filter((h) => h.at > from).map((h) => `${((h.at - from) / 1000).toFixed(1)} ${h.what}`).join(', ')}`);
const lag = (cut: boolean) => people.map((_, i) => [i, saved[i], shown[i]] as const).filter(([i, s]) => s && cutBefore[i] === cut).map(([, s, d]) => (d ? ((d - (s as number)) / 1000) : Infinity)).sort((a, b) => a - b).map((x) => x.toFixed(1)).join(' ');
console.log(`## [${label}] 돌아온 직후 만든 업무가 화면에 보이기까지(초) 끊겼던 사람 ${lag(true)} | 붙어 있던 사람 ${lag(false)} | 화면 ${JSON.stringify(paths.reduce((n: Record<string, number>, p) => ({ ...n, [p]: (n[p] ?? 0) + 1 }), {}))}`);
process.exit(0);
