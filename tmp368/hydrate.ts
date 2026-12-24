import { startChrome, waitFor } from './chrome.ts';
const web = 'http://localhost:3000', api = 'http://localhost:3002', label = process.argv[2];
const ok = (u: string) => waitFor(async () => { if (!(await fetch(u)).ok) throw new Error(u); }, 60_000);
Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: 'apps/bff', env: { PATH: process.env.PATH!, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3002', BFF_ALLOWED_ORIGINS: web }, stdout: 'ignore', stderr: 'inherit' });
await ok(`${api}/ready`);
Bun.spawn(['bun', 'run', 'dev'], { cwd: 'apps/web', env: { ...process.env, BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: api }, stdout: 'ignore', stderr: 'inherit' });
await ok(`${web}/login`);
const chrome = startChrome({ origins: [web], hostsOnThisMachine: 'nothing.test' });
const page = (await chrome.openPage()) as any;
await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__e=[];for(const k of ['error','warn']){const o=console[k];console[k]=(...a)=>{window.__e.push(k+': '+a.map(x=>x&&x.stack||String(x)).join(' ').slice(0,500));o(...a)}}` });
const visit = async (path: string) => {
  for (let i = 0; i < 3; i++) {
    await page.open(web + path);
    await waitFor(async () => { if (!(await page.evaluate(`[...document.querySelectorAll('button')].some(b=>Object.keys(b).some(k=>k.startsWith('__reactProps')))`))) throw new Error('no ' + path); }, 60_000);
    await Bun.sleep(2500);
  }
  const r = await page.evaluate(`({p:location.pathname,e:window.__e,n:document.querySelectorAll('button').length,dim:document.querySelectorAll('[style*="press-dim"]').length})`);
  console.log(`## [${label}] ${path} → ${r.p} 단추 ${r.n} 딤 ${r.dim} | 콘솔 ${JSON.stringify(r.e)} | 던진 것 ${JSON.stringify((await page.read()).errors)}`);
};
const ssr = async (path: string, cookie = '') => { const h = await (await fetch(web + path, { headers: { cookie } })).text(); return (h.match(/<button[\s\S]*?>/g) ?? []).map((b) => b.replace(/ id="[^"]*"/g, '')); };
console.log(`## [${label}] SSR /login 단추`, JSON.stringify(await ssr('/login')));
await visit('/login');
const post = (proc: string, input: object) => page.evaluate(`fetch('${api}/trpc/${proc}',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:'${JSON.stringify(input)}'}).then(r=>r.status)`);
console.log(await post('auth.signup', { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' }), await post('task.createProject', { name: '프로젝트하나', color: 'blue' }));
const { cookies = [] } = (await page.send('Network.getCookies', { urls: [web] })) as any;
const cookie = cookies.map((c: any) => `${c.name}=${c.value}`).join('; ');
for (const p of ['/today', '/projects', '/insights', '/tasks/new', '/settings']) { console.log(`## [${label}] SSR ${p} 단추`, JSON.stringify(await ssr(p, cookie)).slice(0, 1500)); await visit(p); }
await chrome.close(); process.exit(0);
