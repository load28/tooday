import { openChrome, sleep } from './chrome';
const [web = '', api = ''] = process.argv.slice(2);
const today = new Date().toISOString().slice(0, 10);
const text = async (tab: any) => String(await tab.run("document.body.innerText.replace(/\\s+/g, ' ')")).slice(0, 260);
const task = (title: string) => ({ id: crypto.randomUUID(), title, projectId: null, date: today, startAt: '09:00', durationMin: 30 });
const who = (tab: any) => tab.run(`fetch('${api}/trpc/auth.getCurrentUser', { credentials: 'include' }).then((r) => r.text()).then((t) => t.slice(0, 160))`);
async function changeAccount() {
  const chrome = await openChrome([web, api]); const a = await chrome.tab(); const b = await chrome.tab();
  const user = (name: string) => ({ email: `${name}${Date.now()}@tooday.app`, name, password: crypto.randomUUID() });
  await b.go(`${web}/login`);
  console.log('가입', await b.call(api, 'auth.signup', user('first')), '업무', await b.call(api, 'task.create', task('앞사람 업무')));
  await a.cdp('Page.bringToFront'); await a.go(`${web}/today`);
  console.log('앞 계정으로 연 화면:', await a.path(), await text(a));
  a.requests.length = 0;
  console.log('다른 탭: 로그아웃', await b.call(api, 'auth.logout', {}), '새 계정 가입', await b.call(api, 'auth.signup', user('second')), '업무', await b.call(api, 'task.create', task('뒷사람 업무')), await b.call(api, 'task.createProject', { id: crypto.randomUUID(), name: '뒷사람 프로젝트', color: 'blue' }));
  await sleep(32000);
  console.log('32초 뒤 열려 있던 화면:', await a.path(), await text(a), '| 요청', a.requests.join(', '));
  await a.run(`[...document.querySelectorAll('button, a')].find((e) => e.textContent.includes('프로젝트'))?.click()`); await sleep(2500);
  console.log('프로젝트 탭:', await a.path(), await text(a));
  console.log('쿠키의 계정:', await who(a));
  chrome.close();
}
async function slowLogin() {
  const chrome = await openChrome([web, api]); const tab = await chrome.tab();
  const account = { email: `slow${Date.now()}@tooday.app`, name: '느림', password: crypto.randomUUID() };
  await tab.go(`${web}/login`); await tab.call(api, 'auth.signup', account); await tab.call(api, 'auth.logout', {});
  await tab.go(`${web}/today`); await tab.go(`${web}/login`);
  await tab.run(`(() => { const set = (i, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); }; const [e, p] = document.querySelectorAll('input'); set(e, '${account.email}'); set(p, '${account.password}'); })()`);
  await tab.latency(1800); await tab.run(`window.__seen.length = 0; document.querySelector('form').requestSubmit()`);
  await sleep(11000);
  console.log('느린 연결에서 로그인:', (await tab.seen()).map((s) => `${s.path} "${s.t.slice(0, 26)}"`).join(' → '), '| 요청', tab.requests.join(', '), tab.problems.slice(0, 2).join(' ## '));
  chrome.close();
}
await Promise.all([changeAccount(), slowLogin()]);
process.exit(0);
