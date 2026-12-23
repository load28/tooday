import { openChrome, sleep } from './chrome';
const [web = '', api = ''] = process.argv.slice(2);
const same = new URL(web).hostname === new URL(api).hostname;
type Tab = Awaited<ReturnType<Awaited<ReturnType<typeof openChrome>>['tab']>>;
let n = 0;
const flush = () => Bun.spawnSync(['bash', '-c', "docker exec $(docker ps -q --filter publish=6379) redis-cli --scan --pattern '*rate*' | xargs -r docker exec $(docker ps -q --filter publish=6379) redis-cli del; docker exec $(docker ps -q --filter publish=6379) redis-cli --scan | cut -c1-30 | sort | uniq -c | head"], { stdout: 'ignore' });
async function signUp(tab: Tab, name: string) {
  flush();
  const email = `${name}${Date.now()}${n++}@tooday.app`; const password = `correct-horse-${Date.now()}`;
  const status = await tab.call(api, 'auth.signup', { email, name, password });
  const made = await tab.run(`fetch(${JSON.stringify(`${api}/trpc/task.createProject`)}, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: crypto.randomUUID(), name: ${JSON.stringify(`프로젝트-${name}`)}, color: 'blue' }) }).then((r) => r.status)`);
  if (status !== 200 || made !== 200) console.log('준비 실패', status, made);
  return { email, password };
}
const show = async (label: string, tab: Tab) => {
  const seen = (await tab.seen()) ?? [];
  console.log(`- ${label}: ${await tab.path()} | 보인 것 ${Array.isArray(seen) ? seen.map((s) => `${s.at}ms ${s.path} "${s.t.slice(0, 50)}"`).join(' → ') : seen} | 요청 ${tab.requests.join(', ')}${tab.problems.length ? ` | 오류 ${[...new Set(tab.problems)].join(' ## ')}` : ''}`);
};
const headersOf = async (label: string, path: string, cookie = '', init: RequestInit = {}) => {
  const r = await fetch(`http://localhost:3000${path}`, { redirect: 'manual', headers: { cookie, accept: 'text/html' }, ...init });
  const body = await r.text(); const h = Object.fromEntries([...r.headers].filter(([k]) => k !== 'date').map(([k, v]) => [k, v.replace(/nonce-[^']+/g, 'nonce-X')]));
  const nonce = r.headers.get('content-security-policy')?.match(/nonce-([^']+)/)?.[1];
  const inline = [...body.matchAll(/<script(?![^>]*\ssrc=)([^>]*)>/g)].map((m) => m[1] ?? '');
  console.log(`- 헤더 ${label} ${init.method ?? 'GET'} ${path}: ${r.status} ${JSON.stringify(h)} | 인라인 ${inline.length}개 가운데 nonce 맞음 ${inline.filter((a) => nonce && a.includes(nonce)).length} | 본문 ${body.length}자, 이메일 ${body.includes('@tooday.app')}, 표시 ${body.includes('<output')}`);
};
const chrome = await openChrome([web, api]);
const tab = await chrome.tab();
await tab.go(`${web}/login`);
const a = await signUp(tab, '가');
const cookiesA = await tab.cookies();
const header = cookiesA.map((c) => `${c.name}=${c.value}`).join('; ');
if (same) {
  for (const path of ['/', '/projects', '/projects/bad-id', '/nope', '/login']) { await headersOf('손님', path); await headersOf('로그인', path, header); }
  await headersOf('손님', '/projects', '', { method: 'HEAD' });
}
const access = cookiesA.find((c) => c.name === 'tooday_access');
const expire = (t: Tab) => t.cdp('Network.deleteCookies', { name: access.name, url: api });

{ // 접근성 이름
  await expire(tab); await tab.holdAnswers('getCurrentUser');
  await tab.cdp('Page.navigate', { url: `${web}/projects` }); const held = await tab.held(); await sleep(300);
  const tree = await tab.cdp('Accessibility.getFullAXTree');
  console.log(`- 접근성(확인 ${held}개 붙잡음, ${await tab.path()}): ${(tree.nodes ?? []).filter((x: any) => !x.ignored && x.role?.value !== 'InlineTextBox').map((x: any) => `${x.role?.value}"${x.name?.value ?? ''}"${(x.properties ?? []).filter((p: any) => ['live', 'busy'].includes(p.name)).map((p: any) => `[${p.name}=${p.value.value}]`).join('')}`).slice(0, 14).join(', ')}`);
  await tab.letGo(); await tab.settle(); await show('놓은 뒤', tab);
}
for (const [label, act] of [
  ['다른 탭에서 모두 로그아웃', async (o: Tab) => { await o.call(api, 'auth.logoutAll', {}); }],
  ['다른 탭에서 나로 바꿈', async (o: Tab) => { await signUp(o, '나'); }],
] as const) for (const at of ['getCurrentUser', 'task.snapshot']) {
  await tab.go(`${web}/login`); await signUp(tab, '가');
  const other = await chrome.tab(); await other.go(`${web}/login`);
  await tab.holdAnswers(at); tab.requests.length = 0; tab.problems.length = 0;
  await tab.cdp('Page.navigate', { url: `${web}/projects` });
  const held = same ? 0 : await tab.held();
  await act(other); await tab.letGo(); await tab.settle(2500);
  await show(`${at} 답을 붙잡은 사이(${held}) ${label}`, tab);
  console.log(`  본 이름: 가 ${JSON.stringify(await tab.seen()).includes('프로젝트-가')} / 나 ${JSON.stringify(await tab.seen()).includes('프로젝트-나')}`);
}
{ // 뒤로 가기
  await tab.go(`${web}/login`); await signUp(tab, '가');
  await tab.go(`${web}/projects`); await tab.go('about:blank'); await tab.call(api, 'auth.logoutAll', {});
  const other = await chrome.tab(); await other.go(`${web}/login`); await other.call(api, 'auth.logoutAll', {});
  tab.requests.length = 0; await tab.run('history.back()'); await tab.settle(2500); await show('로그아웃한 뒤 뒤로 가기', tab);
  await tab.go(`${web}/projects`); await show('그 뒤 /projects 새로 열기', tab);
  await tab.go('about:blank'); await other.go(`${web}/login`); await signUp(other, '나');
  tab.requests.length = 0; await tab.run('history.back()'); await tab.settle(2500); await show('손님으로 연 화면을 로그인한 뒤 뒤로 가기', tab);
}
{ // 쿠키는 남고 세션은 폐기됨
  await tab.go(`${web}/login`); await signUp(tab, '가'); const dead = await tab.cookies();
  await tab.call(api, 'auth.logoutAll', {});
  for (const how of ['누르기', '올리고 바로 누르기', '올리고 기다렸다 누르기'] as const) {
    await tab.setCookies(dead); await tab.go(`${web}/login`); tab.requests.length = 0;
    const at = await tab.center('가입하기');
    if (how === '누르기') { await tab.run(`[...document.querySelectorAll('a')].find((e) => e.textContent.trim() === '가입하기').click()`); }
    else { await tab.mouse('mouseMoved', at); if (how.includes('기다')) { await tab.settle(1500); await show('  올리기만', tab); } await tab.mouse('mousePressed', at); await tab.mouse('mouseReleased', at); }
    await tab.settle(2000); await show(`폐기된 쿠키로 /login에서 가입하기 ${how}`, tab);
  }
  for (const path of ['/', '/projects', '/signup']) { await tab.setCookies(dead); await tab.go(web + path, 2500); await show(`폐기된 쿠키로 ${path}`, tab); console.log(`  기록 길이 ${await tab.run('history.length')}`); }
}
{ // 쓰던 중 폐기
  await tab.go(`${web}/login`); await signUp(tab, '가'); await tab.go(`${web}/projects`);
  const other = await chrome.tab(); await other.go(`${web}/login`); const dead = await other.cookies(); await other.call(api, 'auth.logoutAll', {}); await other.setCookies(dead);
  tab.requests.length = 0; await tab.run(`[...document.querySelectorAll('a')].find((e) => e.textContent.trim() === '인사이트').click()`); await tab.settle(2500); await show('쓰던 중 폐기되고 인사이트로 옮기기', tab);
}
{ // 손님이 로그인에서 가입으로
  const guest = await openChrome([web, api]); const g = await guest.tab();
  await g.go(`${web}/login`); g.requests.length = 0; await g.run(`[...document.querySelectorAll('a')].find((e) => e.textContent.trim() === '가입하기').click()`); await g.settle(); await show('손님이 /login에서 가입하기', g);
  await g.go(`${web}/login`); await g.cdp('Network.setBlockedURLs', { urls: [`${api}/*`] }); g.requests.length = 0;
  await g.run(`[...document.querySelectorAll('a')].find((e) => e.textContent.trim() === '가입하기').click()`); await g.settle(); await show('API에 닿지 못한 손님이 가입하기', g);
  await g.go(`${web}/`); await show('API에 닿지 못한 손님이 /', g);
  await g.cdp('Network.setBlockedURLs', { urls: [] });
  // 로그인 양식으로 들어가며 스냅샷이 늦음
  await g.go(`${web}/login`); const { email, password } = await signUp(g, '다'); await g.call(api, 'auth.logoutAll', {});
  await g.go(`${web}/login`); flush(); await g.holdAnswers('task.snapshot'); g.requests.length = 0;
  for (const [i, text] of [email, password].entries()) { await g.run(`document.querySelectorAll('input')[${i}].focus()`); await g.cdp('Input.insertText', { text }); }
  await g.run(`document.querySelector('form').requestSubmit()`); const held = await g.held(); await sleep(3000); await g.letGo(); await g.settle(); await show(`양식으로 로그인, 스냅샷(${held}) 3초 늦음`, g);
  guest.close();
}
chrome.close();
process.exit(0);
