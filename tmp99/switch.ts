import { openChrome, sleep } from './chrome';
const [web = '', api = '', only = ''] = process.argv.slice(2);
const today = new Date().toISOString().slice(0, 10);
const task = (title: string) => ({ id: crypto.randomUUID(), title, projectId: null, date: today, startAt: '09:00', durationMin: 30 });
const user = (name: string) => ({ email: `${name}-${crypto.randomUUID().slice(0, 8)}@tooday.app`, name, password: crypto.randomUUID() });
const chrome = await openChrome([web, api]);
type Tab = Awaited<ReturnType<typeof chrome.tab>>;
const opened: Tab[] = [];
const openTab = async () => { const tab = await chrome.tab(); opened.push(tab); return tab; };
const read = (tab: Tab, procedure: string, input?: object) => tab.run(`fetch('${api}/trpc/${procedure}${input ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}', { credentials: 'include' }).then((r) => r.text())`);
const titles = async (tab: Tab) => [...String(await read(tab, 'task.changes', { cursor: 0 })).matchAll(/"title":"([^"]+)"/g)].map(([, t]) => t).join(', ') || '(없음)';
const email = async (tab: Tab) => /"email":"([a-z]+)-/.exec(String(await read(tab, 'auth.getCurrentUser')))?.[1] ?? '없음';
const text = async (tab: Tab) => String(await tab.run("document.body.innerText.replace(/\\s+/g, ' ')")).slice(0, 150);
const click = (tab: Tab, label: string) => tab.run(`(() => { const b = [...document.querySelectorAll('button, a')].find((e) => e.textContent.trim().includes('${label}')); b?.click(); return b ? '누름' : '단추 없음'; })()`);
const type = (tab: Tab, value: string) => tab.run(`(() => { const i = document.querySelector('input[name=title]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '${value}'); i.dispatchEvent(new Event('input', { bubbles: true })); return i.value; })()`);
const typed = (tab: Tab) => tab.run("document.querySelector('input[name=title]')?.value");
const mark = (tab: Tab) => tab.run('window.__mark = 1');
const kept = async (tab: Tab) => ((await tab.run('window.__mark')) === 1 ? '그대로' : '새로 열림');

async function tabs(path: string) {
  const other = await openTab(); await other.go(`${web}/login`);
  await other.call(api, 'auth.logout', {});
  const first = user('first');
  await other.call(api, 'auth.signup', first); await other.call(api, 'task.create', task('앞사람 업무')); await other.call(api, 'task.createProject', { id: crypto.randomUUID(), name: '앞사람 프로젝트', color: 'blue' });
  const tab = await openTab(); await tab.cdp('Page.bringToFront'); await tab.go(`${web}${path}`); await mark(tab);
  const change = async () => {
    await other.call(api, 'auth.logout', {}); await other.call(api, 'auth.signup', user('second'));
    await other.call(api, 'task.create', task('뒷사람 업무')); await other.call(api, 'task.createProject', { id: crypto.randomUUID(), name: '뒷사람 프로젝트', color: 'mint' });
    tab.requests.length = 0;
  };
  return { tab, other, change, first };
}
const scenes: Record<string, () => Promise<void>> = {
  async 저장() {
    const { tab, other, change } = await tabs('/tasks/new');
    await type(tab, '앞사람이 쓴 업무'); await change();
    console.log('저장:', await click(tab, '만들기')); await sleep(2500);
    console.log('  화면', await tab.path(), await kept(tab), '| 쓰던 제목:', await typed(tab), '| 요청', tab.requests.join(', '));
    console.log('  뒤 계정의 업무:', await titles(other), '|', await text(tab), '| 오류', tab.problems.slice(0, 2).join(' ## '));
  },
  async 둘러보기() {
    const { tab, change } = await tabs('/today'); await change();
    await click(tab, '프로젝트'); await sleep(2500);
    console.log('둘러보기: ', await tab.path(), await kept(tab), await text(tab), '| 요청', tab.requests.join(', '));
  },
  async 가만히() {
    const { tab, change } = await tabs('/today'); await change(); const at = Date.now();
    while (Date.now() - at < 36000 && (await kept(tab)) === '그대로') await sleep(500);
    await sleep(1500);
    console.log('가만히:', Math.round((Date.now() - at) / 1000), '초', await kept(tab), await text(tab), '| 요청', tab.requests.join(', '));
  },
  async 모든기기로그아웃() {
    const { tab, other, change } = await tabs('/settings'); await change();
    await click(tab, '모든 기기에서 로그아웃'); await sleep(800); await click(tab, '모두 로그아웃'); await sleep(2500);
    console.log('모든 기기 로그아웃: 화면', await tab.path(), await kept(tab), await text(tab), '| 쿠키의 계정:', await email(other), '| 요청', tab.requests.join(', '));
  },
  async 로그아웃() {
    const { tab, other, change } = await tabs('/settings'); await change();
    await tab.run(`[...document.querySelectorAll('button')].find((e) => e.textContent.trim() === '로그아웃')?.click()`); await sleep(800);
    await tab.run(`[...document.querySelectorAll('[role=dialog] button')].find((e) => e.textContent.includes('로그아웃'))?.click()`); await sleep(2500);
    console.log('로그아웃: 화면', await tab.path(), await text(tab), '| 쿠키의 계정:', await email(other), '| 요청', tab.requests.join(', '));
  },
  async 액세스만료뒤저장() {
    const { tab, other, change } = await tabs('/tasks/new');
    await type(tab, '앞사람이 쓴 업무'); await change();
    await tab.cdp('Network.deleteCookies', { name: 'tooday_access', url: api });
    await click(tab, '만들기'); await sleep(3000);
    console.log('액세스 만료 뒤 저장: 화면', await tab.path(), await kept(tab), '| 뒤 계정의 업무:', await titles(other), '| 요청', tab.requests.join(', '));
  },
  async 쓰다가_로그아웃만_저장() {
    const { tab, other } = await tabs('/tasks/new'); await type(tab, '쓰던 글'); await other.call(api, 'auth.logout', {}); tab.requests.length = 0;
    await click(tab, '만들기'); await sleep(2500);
    console.log('다른 탭에서 로그아웃만, 저장: 화면', await tab.path(), '| 쓰던 제목:', await typed(tab), '|', await text(tab), '| 요청', tab.requests.join(', '));
    await tab.run('history.back()'); await sleep(1500); console.log('  뒤로 가면', await tab.path(), '| 쓰던 제목:', await typed(tab));
  },
  async 쓰다가_로그아웃만_가만히() {
    const { tab, other } = await tabs('/tasks/new'); await type(tab, '쓰던 글'); await other.call(api, 'auth.logout', {}); const at = Date.now();
    while (Date.now() - at < 40000 && (await typed(tab)) === '쓰던 글') await sleep(250);
    console.log('다른 탭에서 로그아웃만, 가만히:', Math.round((Date.now() - at) / 1000), '초 뒤', await tab.path(), '| 쓰던 제목:', await typed(tab));
  },
  async 쓰다가_계정바뀜_가만히() {
    const { tab, change } = await tabs('/tasks/new'); await type(tab, '쓰던 글'); await change(); const at = Date.now();
    while (Date.now() - at < 40000 && (await typed(tab)) === '쓰던 글') await sleep(250);
    await sleep(1000); console.log('다른 탭이 계정을 바꿈, 가만히:', Math.round((Date.now() - at) / 1000), '초 뒤', await tab.path(), await kept(tab), '| 쓰던 제목:', await typed(tab));
  },
  async 같은계정다시로그인() {
    const { tab, other, first } = await tabs('/tasks/new');
    await type(tab, '내 업무'); await other.call(api, 'auth.logout', {}); await other.call(api, 'auth.login', { email: first.email, password: first.password }); tab.requests.length = 0;
    await click(tab, '만들기'); await sleep(2500);
    console.log('같은 계정으로 다시 로그인: 화면', await tab.path(), await kept(tab), '| 업무:', await titles(other), '| 요청', tab.requests.join(', '));
  },
  async 보통쓰기() {
    const { tab, other } = await tabs('/today');
    for (const label of ['프로젝트', '인사이트', '오늘']) { await click(tab, label); await sleep(700); }
    await tab.run("history.pushState({}, '', '/today')");
    console.log('보통 쓰기:', await kept(tab), await text(tab), '| 요청', tab.requests.join(', '), '| 오류', tab.problems.join(' ## ')); void other;
  },
};
for (const [name, run] of Object.entries(scenes)) if (!only || only.split(',').includes(name)) { await run().catch((e) => console.log(name, 'FAILED', e)); for (const tab of opened.splice(0)) await tab.shut(); await sleep(300); }
if (!only) {
  const probe = await chrome.tab(); await probe.go(`${web}/login`);
  await probe.run(`Promise.all([1, 2, 3].map((n) => fetch('${api}/trpc/pub.appConfig?probe=' + n, { credentials: 'include', headers: { 'x-account': 'a' } }).catch(() => {})))`);
  await probe.run(`Promise.all([1, 2, 3].map((n) => fetch('${api}/trpc/pub.appConfig?plain=' + n, { credentials: 'include' }).catch(() => {})))`);
}
chrome.close(); process.exit(0);
