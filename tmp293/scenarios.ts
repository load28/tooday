import { openChrome, sleep } from './chrome';
const [web = '', api = '', ttl = '900000'] = process.argv.slice(2);
const short = Number(ttl) < 60_000;
type Tab = Awaited<ReturnType<Awaited<ReturnType<typeof openChrome>>['tab']>>;
let n = 0;
async function signedIn(prefix = '') {
  const chrome = await openChrome([web, api]);
  const tab = await chrome.tab();
  await tab.go(`${web}/login`);
  const password = `correct-horse-${Date.now()}`; const email = `u${Date.now()}${n++}${prefix}@tooday.app`;
  const status = await tab.call(api, 'auth.signup', { email, name: '하나', password });
  if (status !== 200) console.log('가입 실패', status);
  return { chrome, tab, password, email };
}
const show = async (label: string, tab: Tab) => {
  const seen = await tab.seen();
  console.log(`- ${label}: ${await tab.path()} | 보인 것 ${seen.map((s) => `${s.at}ms ${s.path} "${s.t.slice(0, 24)}"`).join(' → ')} | 요청 ${tab.requests.join(', ')}${tab.problems.length ? ` | 오류 ${[...new Set(tab.problems)].join(' ## ')}` : ''}`);
};
const wait = () => (short ? sleep(Number(ttl) + 1500) : Promise.resolve());
if (process.argv[5] === 'outage') {
  const { execSync } = await import('node:child_process');
  const redis = execSync('docker ps -q --filter publish=6379').toString().trim();
  const last = async (label: string, tab: Tab) => { await show(label, tab); console.log(`    지금 화면: "${String(await tab.run("document.body.innerText.replace(/\\s+/g, ' ')")).slice(0, 110)}"`); };
  const people = await Promise.all(['o', 'p', 'i', 'l'].map((name) => signedIn(name))); const [reopen, mover, idle, login] = people.map(({ tab }) => tab) as [Tab, Tab, Tab, Tab];
  const guest = await openChrome([web, api]); const gtab = await guest.tab();
  for (const tab of [reopen, mover, idle]) await tab.go(`${web}/today`);
  await login.go(`${web}/login`); 
  execSync(`docker pause ${redis}`);
  const click = (tab: Tab, text: string) => tab.run(`[...document.querySelectorAll('button, a')].find((b) => b.textContent.includes('${text}'))?.click()`);
  mover.requests.length = 0; idle.requests.length = 0; login.requests.length = 0;
  await Promise.all([
    (async () => { for (const path of ['/today', '/', '/login']) { await reopen.go(web + path, 8000); await last(`Redis 멈춤 ${path}`, reopen); } })(),
    (async () => { await click(mover, '프로젝트'); await sleep(8000); await last('열려 있던 화면에서 프로젝트 탭', mover); })(),
    (async () => { await click(login, '가입'); await sleep(8000); await last('쿠키가 남은 사람이 로그인 화면에서 가입으로', login); })(),
    (async () => { await gtab.go(`${web}/today`, 8000); await last('처음 온 사람 /today', gtab); })(),
  ]);
  await sleep(16000); await last('가만히 둔 화면', idle);
  await reopen.cdp('Network.deleteCookies', { name: 'tooday_access', url: api }); await reopen.go(`${web}/today`, 8000); await last('액세스 만료 /today', reopen);
  execSync(`docker unpause ${redis}`); mover.requests.length = 0; idle.requests.length = 0; await sleep(3000);
  await reopen.go(`${web}/today`); await last('Redis가 돌아온 뒤 새로 열기', reopen);
  await sleep(30000); await last('돌아온 뒤 35초: 프로젝트 탭을 누른 화면', mover); await last('돌아온 뒤 35초: 가만히 둔 화면', idle);
  for (const { chrome } of people) chrome.close(); guest.close(); process.exit(0);
}
if (process.argv[5] !== 'time') {
{
  const { chrome, tab } = await signedIn();
  for (const path of ['/today', '/', '/tasks/new', '/projects', '/insights', '/settings', '/login']) { await wait(); await tab.go(web + path); await show(`로그인한 사용자가 ${path}`, tab); }
  await wait(); await tab.go(`${web}/projects`); await tab.go(`${web}/settings`); await tab.run('history.back()'); await sleep(2500); await show('뒤로 가기(설정 → 프로젝트)', tab);
  const project = await tab.run(`fetch(${JSON.stringify(`${api}/trpc/task.createProject`)}, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: crypto.randomUUID(), name: '앱', color: 'blue' }) }).then((r) => r.json()).then((j) => j.result?.data.project.id ?? JSON.stringify(j))`);
  await wait(); await tab.go(`${web}/projects/${project}`); await show('딥링크 /projects/:id', tab);
  await wait(); await tab.go(`${web}/projects/bad-id`); await show('형식이 틀린 딥링크', tab);
  if (short) {
    const second = await chrome.tab();
    await wait();
    await Promise.all([tab.go(`${web}/today`), second.go(`${web}/projects`)]);
    await show('두 탭 함께 1', tab); await show('두 탭 함께 2', second);
  }
  console.log('전체 로그아웃', await tab.call(api, 'auth.logoutAll', {}));
  await tab.go(`${web}/today`, 3000); await show('세션이 폐기된 뒤(쿠키도 지워짐) /today', tab);
  chrome.close();
}
{
  const { chrome, tab } = await signedIn('r');
  const cookies = (await tab.cdp('Network.getAllCookies')).cookies;
  await tab.call(api, 'auth.logoutAll', {});
  for (const c of cookies) await tab.cdp('Network.setCookie', { name: c.name, value: c.value, domain: c.domain, path: c.path, httpOnly: true, sameSite: c.sameSite, expires: c.expires });
  await tab.go(`${web}/today`, 4000); await show('쿠키는 남고 세션은 폐기됨 /today', tab);
  chrome.close();
}
{
  const chrome = await openChrome([web, api]); const tab = await chrome.tab();
  for (const path of ['/', '/today', '/projects/bad-id', '/login']) { await tab.go(web + path); await show(`처음 온 사람이 ${path}`, tab); }
  chrome.close();
}
}
if (process.argv[5] !== 'walk') {
  const { chrome, tab } = await signedIn('l'); const guest = await openChrome([web, api]); const gtab = await guest.tab();
  await tab.go(`${web}/today`); await gtab.go(`${web}/`);
  const same = new URL(web).hostname === new URL(api).hostname;
  for (const ms of [0, 50, 150, 300]) for (const [who, t, path, want, expired] of [['로그인', tab, '/today', '남았어요', false], ['액세스 만료', tab, '/today', '남았어요', true], ['처음', gtab, '/', '로그인', false]] as const) {
    const first: number[] = [], done: number[] = [];
    for (let i = 0; i < 5; i++) {
      if (expired) await t.cdp('Network.deleteCookies', { name: 'tooday_access', url: api });
      await t.latency(ms); await t.go(web + path, 700); await t.latency(0);
      const seen = await t.seen(); first.push(seen[0]?.at ?? -1); done.push(seen.find((s) => s.t.includes(want))?.at ?? -1);
    }
    const mid = (l: number[]) => l.sort((a, b) => a - b)[2];
    console.log(`시간 지연=${ms}ms ${who} ${path}: 처음 보임 ${mid(first)}ms, "${want}" ${mid(done)}ms`);
  }
  if (!same) {
    await tab.cdp('Network.setBlockedURLs', { urls: [`${api}/*`] });
    await tab.go(`${web}/today`, 4000); await show('브라우저가 API에 닿지 못함', tab);
    await tab.cdp('Network.setBlockedURLs', { urls: [] });
    await tab.go(`${web}/today`); await show('다시 닿은 뒤 새로 열기', tab);
    const { execSync } = await import('node:child_process');
    const redis = execSync('docker ps -q --filter publish=6379').toString().trim();
    execSync(`docker pause ${redis}`); await tab.go(`${web}/today`, 5000); await show('Redis가 멈춘 채', tab);
    await tab.cdp('Network.deleteCookies', { name: 'tooday_access', url: api }); await tab.go(`${web}/today`, 5000); await show('Redis가 멈추고 액세스도 만료', tab);
    execSync(`docker unpause ${redis}`); await sleep(3000); await tab.go(`${web}/today`); await show('Redis가 돌아온 뒤 새로 열기', tab);
  }
  chrome.close(); guest.close();
}
process.exit(0);
