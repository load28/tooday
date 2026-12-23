import { openChrome } from './chrome';
const [web = '', api = ''] = process.argv.slice(2);
const chrome = await openChrome([web, api]);
const [t, o] = [await chrome.tab(), await chrome.tab()];
const count = new Map<string, number>();
const note = async (label: string, tab: typeof t) => {
  const seen = ((await tab.seen()) as { t: string; path: string }[]).map((s) => (s.t.includes('went wrong') ? '오류' : s.t.includes('프로젝트-가') ? '목록' : s.t.startsWith('TooDay 로그인') ? '로그인' : s.t === '(표시)' ? '표시' : s.t.slice(0, 16)));
  const line = `${label}: ${seen.join(' → ')} | ${await tab.path()}`; count.set(line, (count.get(line) ?? 0) + 1);
};
let n = 0;
async function signUp(tab: typeof t) {
  await tab.go(`${web}/login`, 300);
  const status = await tab.call(api, 'auth.signup', { email: `f${Date.now()}${n++}@tooday.app`, name: '가', password: `correct-horse-${n}-battery` });
  const made = await tab.run(`fetch(${JSON.stringify(`${api}/trpc/task.createProject`)}, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: crypto.randomUUID(), name: '프로젝트-가', color: 'blue' }) }).then((r) => r.status)`);
  if (status !== 200 || made !== 200) console.log('준비 실패', status, made);
}
for (let i = 0; i < 12; i++) {
  await signUp(t); await o.go(`${web}/projects`, 300); await t.go(`${web}/projects`, 400); await t.go('about:blank', 100);
  await o.call(api, 'auth.logoutAll', {}); await t.run('history.back()'); await t.settle(700); await note('로그아웃한 뒤 뒤로 가기', t);
}
for (let i = 0; i < 12; i++) {
  await signUp(t); await o.go(`${web}/projects`, 300); await t.go(`${web}/projects`, 400);
  const dead = await o.cookies(); await o.call(api, 'auth.logoutAll', {}); await o.setCookies(dead);
  await t.run(`[...document.querySelectorAll('button')].find((e) => e.textContent.trim() === '인사이트').click()`); await t.settle(700); await note('쓰던 중 폐기되고 인사이트로 옮기기', t);
}
for (const [line, times] of count) console.log(`${times}번 ${line}`);
chrome.close(); process.exit(0);
