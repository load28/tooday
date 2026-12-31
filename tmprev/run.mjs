import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
let log = [], round = 0, seen = -1, value = '', focus = '';
const page = `<!doctype html><meta charset=utf-8><title>IMETEST</title><form><input id=i autofocus style="width:95vw;height:85vh;font-size:40px"><button>go</button></form><script>
const i = document.getElementById('i'); let r = -1; const t0 = performance.now();
let chain = Promise.resolve();
const say = (s) => { const body = Math.round(performance.now() - t0) + ' ' + s; chain = chain.then(() => fetch('/log', { method: 'POST', body })); };
for (const n of ['keydown', 'keyup']) addEventListener(n, (e) => say(n + ' ' + e.key + '/' + e.keyCode + (e.isComposing ? ' composing' : '') + (e.repeat ? ' REPEAT' : '')), true);
for (const n of ['compositionstart', 'compositionend']) addEventListener(n, (e) => say(n + ' ' + e.data), true);
addEventListener('submit', (e) => { e.preventDefault(); say('SUBMIT ' + i.value); }, true);
setInterval(async () => { const n = Number(await (await fetch('/round', { method: 'POST', body: i.value, headers: { 'x-focus': document.hasFocus() + ',' + document.activeElement?.tagName + ',' + innerWidth + 'x' + innerHeight + ',' + navigator.userAgent.split(' ').slice(-2).join(' ') } })).text()); if (n !== r) { r = n; i.blur(); i.value = ''; i.focus(); fetch('/seen', { method: 'POST', body: String(n) }); } }, 100);
</script>`;
const server = createServer((req, res) => {
  let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
    if (req.url === '/log') log.push(body);
    if (req.url === '/round') { value = body; focus = req.headers['x-focus']; res.end(String(round)); return; }
    if (req.url === '/seen') seen = Number(body);
    if (req.url === '/') { res.setHeader('content-type', 'text/html'); res.end(page); return; }
    res.end('');
  });
}).listen(4567);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const keys = (...a) => { const o = execFileSync(join('tmprev', mac ? 'keys' : 'keys.exe'), a.map(tr).map((k, n, l) => (mac && k === 'down:36' && l.slice(0, n).includes('down:36') ? 'again:36' : k)), { encoding: 'utf8' }).trim(); if (o) console.log('   ' + o); };
const fresh = async () => { round += 1; for (let n = 0; seen !== round && n < 100; n += 1) await sleep(100); await sleep(200); log = []; };
const G = 'tap:47', K = 'tap:4B', S = 'tap:53', ENTER = '0D', HANGUL = 'tap:15';
const K_ = 'tap:52', G2 = 'tap:4B';
const held = ['down:0D', 'wait:500', ...Array.from({ length: 5 }, () => ['down:0D', 'wait:30']).flat(), 'up:0D'];
const mac = process.platform === 'darwin';
const tr = (k) => { if (!mac) return k; const m = { 'tap:47': 'tap:5', 'tap:4B': 'tap:40', 'tap:53': 'tap:1', 'tap:52': 'tap:15', 'tap:20': 'tap:49', 'up:0D': 'up:36', 'down:0D': 'down:36' }; return m[k] ?? k; };
const browsers = {
  mac_chrome: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', (d) => [`--user-data-dir=${d}`, '--no-first-run', '--no-default-browser-check', '--new-window', 'http://localhost:4567/']],
  mac_safari: ['/usr/bin/open', () => ['-a', 'Safari', 'http://localhost:4567/']],
  chrome: ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', (d) => [`--user-data-dir=${d}`, '--no-first-run', '--no-default-browser-check', '--new-window', 'http://localhost:4567/']],
  edge: ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', (d) => [`--user-data-dir=${d}`, '--no-first-run', '--no-default-browser-check', '--new-window', 'http://localhost:4567/']],
  firefox: ['C:\\Program Files\\Mozilla Firefox\\firefox.exe', (d) => ['-profile', d, '-no-remote', '-new-window', 'http://localhost:4567/']],
};
for (const [name, [exe, args]] of Object.entries(browsers).filter(([n]) => n === process.argv[2])) {
  try {
    console.log(`==== ${name}`);
    seen = -1;
    const dir = mkdtempSync(join(tmpdir(), 'b-'));
    if (name === 'firefox') writeFileSync(join(dir, 'user.js'), ['browser.aboutwelcome.enabled', 'datareporting.policy.dataSubmissionEnabled', 'browser.shell.checkDefaultBrowser', 'termsofuse.enabled', 'browser.termsofuse.enabled', 'browser.preonboarding.enabled', 'trailhead.firstrun.didSeeAboutWelcome'].map((k) => `user_pref(${JSON.stringify(k)}, ${k.startsWith('trail')});`).join('\n') + '\nuser_pref("termsofuse.bypassNotification", true);\nuser_pref("datareporting.policy.dataSubmissionPolicyBypassNotification", true);\n');
    if (mac) keys('korean');
    const child = spawn(exe, args(dir), { stdio: 'ignore' });
    child.on('error', (e) => console.log('spawn ' + e.message));
    await sleep(8000);
    if (mac) { execFileSync('osascript', ['-e', `tell application "${name === 'mac_safari' ? 'Safari' : 'Google Chrome'}" to activate`]); await sleep(500); execFileSync('open', ['-a', 'Finder']); await sleep(700); execFileSync('open', ['-a', 'Google Chrome']); await sleep(700); keys('korean'); } else keys('front:IMETEST', 'info');
    await fresh();
    keys(G, K, S, 'wait:300');
    await sleep(500);
    console.log(`   typed value: ${value} focus=${focus} seen=${seen} round=${round} log=${log.length}`);
    if (!mac && !/[가-힣ㄱ-ㅎ]/.test(value)) { keys(HANGUL); await fresh(); keys(G, K, S, 'wait:300'); await sleep(500); console.log(`   after hangul key: ${value}`); }
    const runs = {
      '한글을 치고 Enter 한 번(60ms)': [G, K, S, 'down:0D', 'wait:60', 'up:0D'],
      '한글을 치고 Enter 한 번(150ms)': [G, K, S, 'down:0D', 'wait:150', 'up:0D'],
      '한 글자(가) 치고 Enter 한 번': [K_, G2, 'down:0D', 'wait:60', 'up:0D'],
      '낱자(ㄱ) 치고 Enter 한 번': ['tap:52', 'down:0D', 'wait:60', 'up:0D'],
      '한글, 빈칸, Enter 한 번': [G, K, S, 'tap:20', 'down:0D', 'wait:60', 'up:0D'],
      '한글을 치고 Enter 누르고 있기': [G, K, S, ...held],
      '조합 없이 Enter 한 번': ['down:0D', 'wait:60', 'up:0D'],
      '조합 없이 Enter 누르고 있기': held,
    };
    for (const [what, seq] of Object.entries(runs)) for (let n = 1; n <= (what.includes('60ms') ? 3 : 1); n += 1) {
      await fresh();
      keys(...seq);
      await sleep(700);
      console.log(`-- ${name} | ${what} ${n}`);
      const at = log.findLastIndex((l) => /keyup s\/|keyup Process|keyup ㄴ|keyup  /.test(l));
      const lines = log.slice(0);
      const out = []; for (const l of lines) { const s = l.replace(/^\d+ /, ''); const last = out.at(-1); if (last && last[0] === s) last[1] += 1; else out.push([s, 1]); }
      console.log('   ' + out.map(([s, c]) => (c > 1 ? `${s} x${c}` : s)).join(' | '));
    }
    child.kill();
    execFileSync('taskkill', ['/F', '/IM', exe.split('\\').at(-1), '/T'], { stdio: 'ignore' });
  } catch (e) { console.log(`${name} error ${e.message}`); }
  await sleep(1500);
}
server.close(); process.exit(0);
