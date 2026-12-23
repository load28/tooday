import { readdirSync, existsSync } from 'node:fs';
import { startChrome } from '../scripts/chrome.ts';
const list = () => readdirSync('/tmp').filter((n) => n.startsWith('chrome-'));
console.log('처음', list());
for (let i = 0; i < 12; i++) {
  const c = startChrome({ origins: ['http://localhost:1'], hostsOnThisMachine: '*.tooday.test' });
  const p = await c.openPage(); await p.evaluate('1'); await c.close();
}
await Bun.sleep(1000);
for (const n of list()) console.log(n, Bun.spawnSync(['find', `/tmp/${n}`]).stdout.toString().split('\n').slice(0, 12).join(' '));
