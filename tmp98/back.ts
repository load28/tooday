import { openChrome, sleep } from './chrome';
const [web = '', api = ''] = process.argv.slice(2);
const chrome = await openChrome([web, api]);
const [t, o] = [await chrome.tab(), await chrome.tab()];
await t.cdp('Page.addScriptToEvaluateOnNewDocument', { source: "addEventListener('pageshow', (e) => { window.__restored = e.persisted; })" });
for (let i = 0; i < 4; i++) {
  await t.go(`${web}/login`, 300);
  console.log('가입', await t.call(api, 'auth.signup', { email: `b${Date.now()}@tooday.app`, name: '가', password: `correct-horse-${i}-battery` }));
  await o.go(`${web}/settings`, 300); await t.go(`${web}/projects`, 400); await t.go(i % 2 ? `${web}/robots.txt` : 'about:blank', 100);
  const out = await o.call(api, 'auth.logoutAll', {}); t.requests.length = 0; await t.run('history.back()');
  const at: string[] = [];
  for (const ms of [300, 1000, 2500, 2500, 25_000]) { await sleep(ms); at.push(`+${ms}ms ${await t.path()} ${String(await t.run('document.body.innerText')).includes('한 곳에서') ? '목록' : '-'}`); if (!String(at.at(-1)).includes('/projects')) break; }
  console.log(`로그아웃 ${out}, 되살림 ${await t.run('window.__restored')}: ${at.join(' → ')} | ${t.requests.join(', ')}`);
}
chrome.close(); process.exit(0);
