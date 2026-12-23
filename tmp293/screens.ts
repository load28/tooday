import { execSync } from 'node:child_process';
import { openChrome, sleep } from './chrome';
const [web = '', api = '', label = ''] = process.argv.slice(2);
const redis = execSync('docker ps -q --filter publish=6379').toString().trim();
let n = 0;
async function signedIn() {
  const chrome = await openChrome([web, api]); const tab = await chrome.tab();
  await tab.go(`${web}/login`);
  const status = await tab.call(api, 'auth.signup', { email: `u${Date.now()}${n++}@tooday.app`, name: '하나', password: `correct-horse-${Date.now()}` });
  if (status !== 200) console.log('가입 실패', status);
  return { chrome, tab };
}
const text = (tab: any) => tab.run("document.body.innerText.replace(/\\s+/g, ' ').slice(0, 40)");
for (const stop of [2000, 3000, 3500, 4000, 4200, 4500, 3000, 3500]) {
  const { chrome, tab } = await signedIn();
  await tab.go(`${web}/today`); await sleep(1000);
  execSync(`docker pause ${redis}`); setTimeout(() => execSync(`docker unpause ${redis}`), stop);
  await tab.go(`${web}/today`, 1000); await sleep(Math.min(stop, 8000) + 6000);
  console.log(`[${label}] ${stop}ms 멈춤, /today 새로 엶: ${await tab.path()} "${await text(tab)}" | ${tab.requests.join(', ')} | ${(await tab.seen()).map((s) => `${s.at}ms ${s.path} ${s.t.slice(0, 20)}`).join(' → ')}`);
  await sleep(1000);
  await tab.go(`${web}/today`); await sleep(1000); tab.requests.length = 0;
  execSync(`docker pause ${redis}`); setTimeout(() => execSync(`docker unpause ${redis}`), stop);
  await tab.run(`[...document.querySelectorAll('button, a')].find((b) => b.textContent.includes('프로젝트'))?.click()`);
  await sleep(Math.min(stop, 8000) + 6000);
  console.log(`[${label}] ${stop}ms 멈춤, 프로젝트 탭: ${await tab.path()} "${await text(tab)}" | ${tab.requests.join(', ')}`);
  chrome.close(); await sleep(1000);
}
process.exit(0);
