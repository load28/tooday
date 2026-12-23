import { mkdtempSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
async function once(kind: string) {
  const profile = mkdtempSync(`/tmp/${kind}-`);
  const chrome = Bun.spawn(['google-chrome','--headless=new','--no-sandbox','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdout:'ignore',stderr:'ignore'});
  const f = join(profile,'DevToolsActivePort');
  while (!existsSync(f) || !(await Bun.file(f).text()).includes('\n')) await Bun.sleep(20);
  const [port, path] = (await Bun.file(f).text()).split('\n');
  if (kind === 'close') {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    await new Promise((r) => ws.addEventListener('open', r, { once: true }));
    ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
  } else { await Bun.sleep(100); chrome.kill(kind === 'sigkill' ? 'SIGKILL' : 'SIGTERM'); }
  await chrome.exited;
  try { rmSync(profile, { recursive: true, force: true, ...(kind === 'retry' ? { maxRetries: 10, retryDelay: 50 } : {}) }); } catch (e) { console.log(kind, 'threw', (e as Error).message); }
  return existsSync(profile);
}
for (const kind of ['kill','retry','close','sigkill']) {
  let right = 0; for (let i = 0; i < 25; i++) right += Number(await once(kind));
  await Bun.sleep(1000);
  console.log(kind, '지운 직후 남음', right, '1초 뒤 남음', readdirSync('/tmp').filter((n) => n.startsWith(`${kind}-`)).length);
}
