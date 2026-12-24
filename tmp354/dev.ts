import { startChrome, waitFor } from './chrome.ts';
const l = process.argv[2]; const web = 'http://localhost:3000', api = 'http://localhost:3002';
const ok = (u: string) => waitFor(async () => { if (!(await fetch(u)).ok) throw new Error(u); }, 60_000);
Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: 'apps/bff', env: { PATH: process.env.PATH!, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3002', BFF_ALLOWED_ORIGINS: web }, stdout: 'ignore', stderr: 'inherit' });
await ok(`${api}/ready`);
Bun.spawn(['bun', 'run', 'dev'], { cwd: 'apps/web', env: { ...process.env, BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: api, VITE_BFF_URL: api } as any, stdout: 'ignore', stderr: 'ignore' });
await ok(`${web}/login`);
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' }); const page = (await chrome.openPage()) as any; await page.send('Network.enable');
const a = { email: `${crypto.randomUUID()}@tooday.app`, password: 'tooday-pass-123-xyz' };
const seen = async (n: string) => { await Bun.sleep(2500); const s = await page.read(); console.log(`## dev ${l} ${n} ${s.path} "${s.text.replace(/\s+/g, ' ').slice(0, 24)}" ${JSON.stringify([...new Set(s.errors)]).slice(0, 700)}`); };
for (const p of ['/login', '/signup']) { await page.open(web + p); await seen('익명 예열 ' + p); }
for (const p of ['/', '/login', '/signup']) { await page.open(web + p); await seen('익명 ' + p); }
console.log('가입', await page.evaluate(`fetch('${api}/trpc/auth.signup',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:'${JSON.stringify({ ...a, name: '하나' })}'}).then(r=>r.status)`));
for (const p of ['/today', '/projects', '/insights', '/settings', '/tasks/new']) { await page.open(web + p); await Bun.sleep(1500); }
for (const p of ['/', '/today', '/projects', '/insights', '/settings', '/tasks/new', '/login']) { await page.open(web + p); await seen('로그인 ' + p); }
await chrome.close(); process.exit(0);
