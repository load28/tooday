import { openChrome, sleep } from './chrome';
const [web = '', api = '', which = ''] = process.argv.slice(2);
type Tab = Awaited<ReturnType<Awaited<ReturnType<typeof openChrome>>['tab']>>;
let n = 0;
const chrome = await openChrome([web, api]);
const SKEW = `(() => { const real = Date.now.bind(Date); window.__skew = 0; Date.now = () => real() + window.__skew; })()`;
const newTab = async () => { const t = await chrome.tab(); await t.cdp('Page.addScriptToEvaluateOnNewDocument', { source: SKEW }); return t; };
const click = (t: Tab, text: string) => t.run(`(() => { const e = [...document.querySelectorAll('a,button')].filter((e) => e.textContent.trim() === ${JSON.stringify(text)}).at(-1); e?.click(); return !!e; })()`);
const project = (t: Tab, name: string) => t.run(`fetch(${JSON.stringify(`${api}/trpc/task.createProject`)}, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: crypto.randomUUID(), name: ${JSON.stringify(name)}, color: 'blue' }) }).then((r) => r.status)`);
async function signUp(t: Tab, name: string) {
  const email = `${name === '가' ? 'ga' : 'na'}${Date.now()}${n++}@tooday.app`;
  const s = await t.call(api, 'auth.signup', { email, name, password: crypto.randomUUID() });
  const p = await project(t, `프로젝트-${name}`);
  if (s !== 200 || p !== 200) console.log('준비 실패', s, p);
  return email;
}
const text = async (t: Tab) => String(await t.run(`document.body.innerText.replace(/\\s+/g, ' ')`));
const names = async (t: Tab) => { const s = await text(t); return ['프로젝트-가', '프로젝트-나', '나중-나'].filter((x) => s.includes(x)).join('+') || s.slice(0, 80); };
const goSettings = async (t: Tab) => { await click(t, '오늘'); await t.settle(500); await t.run(`document.querySelector('button[aria-label*="설정"]')?.click()`); await t.settle(700); return `${await t.path()} 이메일 ${await t.run('document.body.innerText.match(/\\S+@tooday.app/)?.[0]')}`; };
if (which === 'settings') {
  const [t, o] = [await newTab(), await newTab()];
  await t.go(`${web}/login`); const email = await signUp(t, '가');
  await t.go(`${web}/settings`); await o.go(`${web}/login`);
  console.log('준비', email.slice(0, 2), await t.path(), '요청', t.requests.join(', '));
  console.log('다른 탭 로그아웃', await o.call(api, 'auth.logoutAll', {})); await t.front(); t.requests.length = 0;
  await t.run(`window.__skew = 16 * 60_000; window.dispatchEvent(new Event('visibilitychange'))`); await t.settle(1200);
  console.log('돌아와 다시 확인한 뒤', await t.path(), '|', (await text(t)).slice(0, 120), '|', t.requests.join(', ')); t.requests.length = 0;
  console.log('누름', await click(t, '모든 기기에서 로그아웃')); await sleep(600);
  console.log('단추들', await t.run(`[...document.querySelectorAll('button')].map((e) => e.textContent.trim()).join(' / ')`));
  await t.run(`[...document.querySelectorAll('[role=dialog] button')][0]?.click()`); await t.settle(1500);
  console.log('RESULT 모든 기기에서 로그아웃 →', await t.path(), '|', (await text(t)).slice(0, 300), '|', t.requests.join(', '));
}
if (which === 'known-null') {
  const [t, o] = [await newTab(), await newTab()];
  const look = async (label: string) => { console.log(label, await t.path(), '|', (await text(t)).slice(0, 110), '| 앞 이메일', (await text(t)).includes('@tooday.app'), '|', t.requests.join(', ')); t.requests.length = 0; };
  const back = async (min: number) => { await t.front(); await t.run(`window.__skew = ${min} * 60_000; window.dispatchEvent(new Event('visibilitychange'))`); await t.settle(1000); };
  await t.go(`${web}/login`); await signUp(t, '가'); await t.go(`${web}/settings`); await o.go(`${web}/login`); t.requests.length = 0;
  await o.call(api, 'auth.logoutAll', {}); await back(16); await look('1 로그아웃을 알게 됨');
  await signUp(o, '나'); const dead = await o.cookies(); await o.call(api, 'auth.logoutAll', {}); await o.setCookies(dead); await back(33); await look('2 다시 로그인했다 폐기되고 창으로 돌아옴');
  await t.run(`document.querySelector('button[aria-label="뒤로"], button')?.click()`); await t.settle(800); await look('3 뒤로 단추');
  await t.go(`${web}/login`); await signUp(t, '다'); await t.go(`${web}/settings`); const dead2 = await t.cookies(); t.requests.length = 0;
  await o.call(api, 'auth.logoutAll', {}); await o.setCookies(dead2); await back(16); await look('4 설정을 오래 열어 둔 사이 폐기되고 돌아옴');
  await t.go(`${web}/login`); await signUp(t, '라'); await t.go(`${web}/settings`); const dead3 = await t.cookies(); t.requests.length = 0;
  await o.call(api, 'auth.logoutAll', {}); await o.setCookies(dead3); await click(t, '모든 기기에서 로그아웃'); await sleep(500); await click(t, '모두 로그아웃'); await t.settle(1000); await look('5 폐기된 뒤 바로 누름');
  await t.setCookies(dead3); await t.go(`${web}/login`); t.requests.length = 0; await click(t, '가입하기'); await t.settle(1200); await look('6 폐기된 쿠키로 가입하기');
}
if (which === 'switch') {
  for (const when of ['새로 여는 틈(이 PR)', '다 연 뒤(전에도)']) {
    const [t, o] = [await newTab(), await newTab()];
    await o.go(`${web}/login`); const ga = await signUp(o, '가'); await t.front();
    if (when.startsWith('새')) await t.holdAnswers('auth.getCurrentUser');
    await t.cdp('Page.navigate', { url: `${web}/projects` });
    const held = when.startsWith('새') ? await t.held() : (await t.settle(1000), 0);
    const out = await o.call(api, 'auth.logoutAll', {}); const na = await signUp(o, '나');
    if (held) await t.letGo(); await t.settle(1500);
    console.log(`\n== ${when} 붙잡음 ${held} 로그아웃 ${out}: ${await t.path()} 보이는 것 ${await names(t)} | ${t.requests.join(', ')}`);
    await sleep(8000); console.log('  8초 뒤', await names(t)); console.log('  나의 다른 탭에서 만들기', await project(o, '나중-나')); await sleep(9000); console.log('  9초 뒤', await names(t));
    console.log('  설정', await goSettings(t), { ga, na });
    await t.run('window.__skew = 16 * 60_000'); await t.run('history.back()'); await t.settle(1000);
    console.log('  16분 뒤 옮김', await t.path(), (await text(t)).slice(0, 120)); await click(t, '프로젝트'); await t.settle(1000); console.log('  한 번 더 옮김', await names(t)); console.log('  설정', await goSettings(t));
    console.log('  오류', [...new Set(t.problems)].join(' ## ').slice(0, 500));
  }
}
if (which === 'paths') {
  const t = await newTab();
  await t.go(`${web}/robots.txt`); await t.go(`${web}/`, 1500); console.log('손님 / →', await t.path(), '기록', await t.run('history.length'));
  await t.run('history.back()'); await t.settle(1000); console.log('  뒤로 →', await t.path());
  await t.go(`${web}/login`); await signUp(t, '가');
  await t.go(`${web}/robots.txt`); await t.go(`${web}/`, 1500); console.log('로그인 / →', await t.path(), '기록', await t.run('history.length'));
  await t.run('history.back()'); await t.settle(1000); console.log('  뒤로 →', await t.path());
  await t.go(`${web}/robots.txt`); await t.go(`${web}/projects`, 1500); await click(t, '오늘'); await t.settle(800); await t.run('history.back()'); await t.settle(800); console.log('앱 안에서 뒤로 →', await t.path(), await names(t)); await t.run('history.back()'); await t.settle(800); console.log('  또 뒤로 →', await t.path());
  await t.cdp('Network.setBlockedURLs', { urls: [`${api}/*`] }); await t.go(`${web}/projects`, 1500); console.log('API 막힘 /projects →', await t.path(), (await text(t)).slice(0, 100));
  await t.cdp('Network.setBlockedURLs', { urls: [] }); await sleep(3000); console.log('  풀린 뒤 그대로', (await text(t)).slice(0, 80)); await t.run('history.back()'); await t.settle(800); await t.run('history.forward()'); await t.settle(1500); console.log('  뒤로 앞으로 →', await t.path(), await names(t));
  await t.go(`${web}/projects`); console.log('  다시 열기 →', await names(t));
  await t.go('about:blank'); await t.cdp('Fetch.enable', { patterns: [{ urlPattern: '*auth.getCurrentUser*', requestStage: 'Request' }] }); await t.holdAnswers('auth.getCurrentUser');
  await t.cdp('Page.navigate', { url: `${web}/projects` });
  for (let i = 0; i < 8; i++) { await sleep(5000); console.log(`  확인의 답이 안 옴 +${(i + 1) * 5}s`, await t.path(), JSON.stringify((await text(t)).slice(0, 80)), await t.run(`!!document.querySelector('output')`)); }
}
chrome.close(); process.exit(0);
