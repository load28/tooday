import { startChrome, waitFor } from './chrome.ts';
export const api = 'http://localhost:3002';
export const builds = { main: 'http://localhost:3000', T352: 'http://localhost:3003' } as const;
export type Build = keyof typeof builds;
export const names = Object.keys(builds) as Build[];
const up = (u: string) => waitFor(async () => { if (!(await fetch(u)).ok) throw new Error(u); }, 60_000);
export async function start() {
  Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: 'apps/bff', env: { PATH: process.env.PATH!, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3002', BFF_ALLOWED_ORIGINS: Object.values(builds).join(',') }, stdout: 'ignore', stderr: 'inherit' });
  await up(`${api}/ready`);
  for (const b of names) {
    Bun.spawn(['node', `/tmp/out-${b}/server/index.mjs`], { env: { PATH: process.env.PATH!, PORT: new URL(builds[b]).port, NODE_ENV: 'production', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: api }, stdout: 'ignore', stderr: 'inherit' });
    await up(`${builds[b]}/robots.txt`);
  }
  const chrome = startChrome({ origins: Object.values(builds), hostsOnThisMachine: 'nothing.test' });
  const page = (await chrome.openPage()) as any;
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__e=[];for(const k of ['error','warn']){const o=console[k];console[k]=(...a)=>{window.__e.push(k+': '+a.map(x=>x&&x.stack||String(x)).join(' ').slice(0,400));o(...a)}}` });
  return { chrome, page };
}
export async function signup(page: any) {
  await page.open(builds.main + '/login');
  const post = (proc: string, input: object) => page.evaluate(`fetch('${api}/trpc/${proc}',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:'${JSON.stringify(input)}'}).then(r=>r.json())`);
  const s = await post('auth.signup', { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' });
  const p = await post('task.createProject', { name: '프로젝트하나', color: 'blue' });
  await post('task.createProject', { name: '프로젝트둘', color: 'green' });
  console.log('가입', !s.error, '프로젝트', !p.error);
}
export { waitFor };
