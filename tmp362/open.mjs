import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const med = (x) => [...x].sort((a, b) => a - b)[Math.floor(x.length / 2)];
let mbps = 1.6, oneWay = 75, passed = 0;
for (const [front, target] of [[3000, 3100], [3001, 3200]]) net.createServer((c) => {
  const up = net.connect(target, '127.0.0.1');
  c.on('data', (d) => setTimeout(() => up.writable && up.write(d), oneWay));
  up.on('data', async (d) => { up.pause(); for (let i = 0; i < d.length; i += 4096) { const part = d.subarray(i, i + 4096); await slot(part.length); passed += part.length; setTimeout(() => c.writable && c.write(part), oneWay); } up.resume(); });
  up.on('close', () => setTimeout(() => c.end(), oneWay * 2 + 200)); c.on('close', () => up.destroy()); up.on('error', () => c.destroy()); c.on('error', () => up.destroy());
}).listen(front, '127.0.0.1');
let free = 0; const slot = (n) => { const now = performance.now(); free = Math.max(free, now) + (n * 8) / (mbps * 1000); return sleep(free - now); };
const dir = mkdtempSync('/tmp/c-');
const chrome = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${dir}`], { stdio: 'ignore' });
while (!existsSync(`${dir}/DevToolsActivePort`)) await sleep(100);
await sleep(300);
const port = readFileSync(`${dir}/DevToolsActivePort`, 'utf8').split('\n')[0];
const cdp = async () => {
  const { webSocketDebuggerUrl, id } = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r)); let n = 0; const w = new Map(); const seen = [];
  ws.addEventListener('message', ({ data }) => { const m = JSON.parse(data); if (m.id) { w.get(m.id)(m); } else seen.push(m); });
  return { seen, id, send: (method, params = {}) => new Promise((r) => { w.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); }) };
};
const visit = async (side) => {
  passed = 0; free = 0;
  const p = await cdp(); await p.send('Page.enable'); await p.send('Runtime.enable'); await p.send('Network.enable'); await p.send('Network.clearBrowserCache'); await p.send('Network.setCacheDisabled', { cacheDisabled: true });
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `(function w(){const i=document.querySelector('input[name="email"]');const k=i&&Object.keys(i).find(k=>k.startsWith('__reactProps'));if(k&&typeof i[k].onChange==='function')window.ready=performance.now();else setTimeout(w,4)})()` });
  await p.send('Page.navigate', { url: `http://127.0.0.1:${side === 'main' ? 3000 : 3001}/login` });
  for (const end = Date.now() + 60000; Date.now() < end; await sleep(50)) {
    const v = (await p.send('Runtime.evaluate', { returnByValue: true, expression: `window.ready&&document.readyState==='complete'?({ready:window.ready,fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime,js:Math.max(...performance.getEntriesByType('resource').filter(e=>/index-.*js/.test(e.name)).map(e=>e.responseEnd)),bytes:performance.getEntriesByType('resource').reduce((s,e)=>s+e.transferSize,0),text:document.body.innerText.replace(/\\s+/g,' '),styled:getComputedStyle(document.querySelector('button')).borderRadius}):null` })).result.result?.value;
    if (v?.fcp) { await sleep(600); const errors = p.seen.filter((m) => m.method === 'Runtime.exceptionThrown').length; const enc = p.seen.filter((m) => m.method === 'Network.responseReceived').map((m) => m.params.response).filter((r) => /assets/.test(r.url)).map((r) => Object.entries(r.headers).find(([k]) => k.toLowerCase() === 'content-encoding')?.[1] ?? '-'); await fetch(`http://127.0.0.1:${port}/json/close/${p.id}`); return { ...v, errors, enc: enc.join(','), passed }; }
  }
  throw new Error('60초 안에 입력을 받지 않음');
};
await visit('main'); await visit('pr');
const shown = {};
for (const [m, o] of [[1.6, 75], [9, 30]]) { mbps = m; oneWay = o; const got = { main: [], pr: [] };
  for (let i = 0; i < 5; i++) for (const s of i % 2 ? ['pr', 'main'] : ['main', 'pr']) got[s].push(await visit(s));
  for (const s of ['main', 'pr']) { const g = got[s]; const f = (k) => Math.round(med(g.map((x) => x[k]))); shown[s] = g[0]; console.log(`## 대리 서버 ${m}Mbps·왕복 ${o * 2}ms ${s}: 첫 그림 ${f('fcp')} / 큰 스크립트 다 받음 ${f('js')} / 입력 받음 ${f('ready')}ms (${Math.round(Math.min(...g.map((x) => x.ready)))}~${Math.round(Math.max(...g.map((x) => x.ready)))}), 받은 바이트 ${f('bytes')}, 오류 ${g.reduce((a, x) => a + x.errors, 0)}, 압축 ${g[0].enc}`); } }
console.log('## 화면의 글과 단추 모양이 같음', shown.main.text === shown.pr.text && shown.main.styled === shown.pr.styled, shown.pr.text.slice(0, 120));
chrome.kill(); process.exit(0);
