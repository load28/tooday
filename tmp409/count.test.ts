import { afterAll, beforeAll, test } from 'bun:test';
import { join } from 'node:path';
import { type Page, startChrome, waitFor } from './chrome409.ts';

const repo = join(import.meta.dir, '..');
const V = process.env.VARIANT ?? '?';
const RECORD = `
  window.__log = [];
  const note = (what) => window.__log.push({ what, t: Math.round(performance.now()) });
  const realFetch = window.fetch;
  window.fetch = function (input, init) {
    const url = String(input instanceof Request ? input.url : input);
    const name = url.includes('/trpc/') ? url.split('/trpc/')[1].split('?')[0] : null;
    if (name) note(name);
    return realFetch.call(this, input, init);
  };
  const RealSource = window.EventSource;
  window.EventSource = class extends RealSource {
    constructor(url, options) {
      super(url, options);
      note('sse-open');
      this.addEventListener('change', () => note('sse-change'));
    }
  };
`;
const TAKES_INPUT = `[...document.querySelectorAll('button')].some((b) => Object.keys(b).some((k) => k.startsWith('__reactProps')))`;

const stops: (() => Promise<unknown>)[] = [];
let chrome: ReturnType<typeof startChrome>;
const envs: { name: string; web: string; api: string; local: string }[] = [];

async function start(command: string[], cwd: string, env: Record<string, string>, readyUrl: string) {
  const s = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH ?? '', ...env }, stdout: 'ignore', stderr: 'inherit' });
  stops.push(() => {
    s.kill();
    return s.exited;
  });
  await waitFor(async () => {
    const r = await fetch(readyUrl);
    if (!r.ok) throw new Error(String(r.status));
  }, 60_000);
}

beforeAll(async () => {
  await start(
    ['bun', '--no-env-file', 'src/index.ts'],
    join(repo, 'apps/bff'),
    {
      DATABASE_URL: process.env.PG_TEST_URL ?? '',
      REDIS_URL: process.env.REDIS_TEST_URL ?? '',
      BFF_PORT: '4202',
      BFF_ALLOWED_ORIGINS: 'http://app.tooday.test:4200,http://localhost:4201',
      BFF_RATE_LIMIT_SIGNUP_IP: '1000',
    },
    'http://localhost:4202/ready',
  );
  await start(['node', '.output/server/index.mjs'], join(repo, 'apps/web'), { PORT: '4200', BFF_PUBLIC_URL: 'http://api.tooday.test:4202', BFF_INTERNAL_URL: 'http://localhost:1' }, 'http://localhost:4200/login');
  await start(['node', '.output/server/index.mjs'], join(repo, 'apps/web'), { PORT: '4201', BFF_PUBLIC_URL: 'http://localhost:4202', BFF_INTERNAL_URL: 'http://localhost:4202' }, 'http://localhost:4201/login');
  envs.push({ name: '호스트 다름(SSR이 쿠키 못 봄)', web: 'http://app.tooday.test:4200', api: 'http://api.tooday.test:4202', local: 'http://localhost:4202' });
  envs.push({ name: '호스트 같음(SSR이 데이터 그림)', web: 'http://localhost:4201', api: 'http://localhost:4202', local: 'http://localhost:4202' });
  chrome = startChrome({ origins: ['http://app.tooday.test:4200', 'http://api.tooday.test:4202', 'http://localhost:4201', 'http://localhost:4202'], hostsOnThisMachine: '*.tooday.test' });
  stops.push(chrome.close);
}, 120_000);
afterAll(async () => {
  for (const s of stops.reverse()) await s();
}, 30_000);

async function newPage(): Promise<Page> {
  const page = await chrome.openPage();
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: RECORD });
  return page;
}

async function signUp(page: Page, env: (typeof envs)[number]) {
  await page.open(`${env.web}/login`);
  await waitFor(async () => {
    if (!(await page.read()).text.includes('가입하기')) throw new Error('login');
  });
  const email = `${crypto.randomUUID()}@tooday.app`;
  const status = await page.evaluate(
    `fetch('${env.api}/trpc/auth.signup',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:${JSON.stringify(JSON.stringify({ email, password: crypto.randomUUID(), name: '하나' }))}}).then((r)=>r.status)`,
  );
  if (status !== 200) throw new Error(`signup ${status}`);
  await page.evaluate(
    `fetch('${env.api}/trpc/task.create',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:${JSON.stringify(JSON.stringify({ id: crypto.randomUUID(), title: '업무', date: new Date().toISOString().slice(0, 10), startAt: '09:00', durationMin: 30 }))}}).then((r)=>r.status)`,
  );
}

async function measure(page: Page, env: (typeof envs)[number], path: string, label: string) {
  await page.open(`${env.web}${path}`);
  await waitFor(async () => {
    if (!(await page.evaluate(TAKES_INPUT))) throw new Error('not ready');
  });
  const ready = Math.round((await page.evaluate('performance.now()')) as number);
  await Bun.sleep(5000);
  const log = (await page.evaluate('window.__log')) as { what: string; t: number }[];
  const count = (what: string) => log.filter((e) => e.what === what).length;
  const first = (what: string) => log.find((e) => e.what === what)?.t ?? '-';
  console.log(
    `COUNT ${V} | ${env.name} | ${label} | task.changes=${count('task.changes')} snapshot=${count('task.snapshot')} sse-open=${count('sse-open')} sse-change=${count('sse-change')} | 입력받음 ${ready}ms, 첫 changes ${first('task.changes')}ms, 첫 sse-change ${first('sse-change')}ms | ${log.filter((e) => e.what !== 'auth.getCurrentUser').map((e) => `${e.what}@${e.t}`).join(' ')}`,
  );
  if ((await page.read()).path !== path) console.log(`COUNT ${V} | 경로가 ${path}가 아님: ${(await page.read()).path}`);
}

for (const round of [1, 2, 3]) {
  test(`round ${round}`, async () => {
    for (const env of envs) {
      const page = await newPage();
      await signUp(page, env);
      await measure(page, env, '/today', `/today #${round}`);
      await measure(page, env, '/projects', `/projects #${round}`);
      const second = await newPage();
      await measure(second, env, '/today', `둘째 탭 /today #${round}`);
      await page.open('about:blank');
      await page.deleteCookie('tooday_access', env.api);
      await measure(page, env, '/today', `액세스 쿠키 지운 뒤 /today #${round}`);
      await second.open('about:blank');
    }
  }, 180_000);
}
