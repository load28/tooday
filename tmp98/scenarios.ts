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
if (!short) {
  const { chrome, tab } = await signedIn('l'); const guest = await openChrome([web, api]); const gtab = await guest.tab();
  await tab.go(`${web}/today`); await gtab.go(`${web}/`);
  for (const ms of [0, 50, 150, 300]) for (const [who, t, path, want] of [['로그인', tab, '/today', '남았어요'], ['처음', gtab, '/', '로그인']] as const) {
    const first: number[] = [], done: number[] = [];
    for (let i = 0; i < 5; i++) {
      await t.latency(ms); await t.go(web + path, 800); await t.latency(0);
      const seen = await t.seen(); first.push(seen[0]?.at ?? -1); done.push(seen.find((s) => s.t.includes(want))?.at ?? -1);
    }
    const mid = (l: number[]) => l.sort((a, b) => a - b)[2];
    console.log(`시간 지연=${ms}ms ${who} ${path}: 처음 보임 ${mid(first)}ms, "${want}" ${mid(done)}ms`);
  }
  chrome.close(); guest.close();
}
process.exit(0);
