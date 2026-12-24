import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { type Page, startChrome, waitFor } from '../scripts/chrome.ts';
const repo = join(import.meta.dir, '..');
const [arm = '', part = 'tabs', reps = '5'] = process.argv.slice(2);
const web = 'http://app.tooday.test:3000', api = 'http://api.tooday.test:3002';
const out = (x: string) => console.log(`## [${arm}/${part}] ${x}`);
let log: string[] = []; let t0 = performance.now(); let holdOk = 0;
const at = () => Math.round(performance.now() - t0);
Bun.serve({ port: 3002, idleTimeout: 255, async fetch(req) {
  const u = new URL(req.url); const n = u.pathname.replace('/trpc/', ''); const watched = n === 'auth.refresh' && req.method === 'POST';
  const r = await fetch(`http://localhost:3012${u.pathname}${u.search}`, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : await req.arrayBuffer(), redirect: 'manual', decompress: false } as RequestInit).catch(() => undefined);
  if (!r) return new Response(null, { status: 502 });
  if (u.pathname.includes('events')) return new Response(r.body, { status: r.status, headers: r.headers });
  const body = await r.arrayBuffer();
  if (watched) { const first = r.status === 200 && !log.some((x) => x.startsWith('200')); log.push(`${r.status}@${at()}`); if (first && holdOk) await Bun.sleep(holdOk); }
  return new Response(body, { status: r.status, headers: r.headers });
} });
const bff = Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: join(repo, 'apps/bff'), env: { PATH: process.env.PATH, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3012', BFF_ALLOWED_ORIGINS: web, BFF_RATE_LIMIT_REFRESH_IP: '100000', BFF_RATE_LIMIT_SIGNUP_IP: '100000', BFF_RATE_LIMIT_LOGIN_IP: '100000', ...(part === 'theft' ? { BFF_REFRESH_REUSE_GRACE_MS: '5000' } : {}) }, stdout: 'pipe', stderr: 'inherit' });
let reuse = 0; void (async () => { const dec = new TextDecoder(); for await (const c of bff.stdout) reuse += dec.decode(c).split('auth_refresh_reuse_detected').length - 1; })();
await waitFor(async () => { const r = await fetch('http://localhost:3012/ready'); if (!r.ok) throw new Error('x'); });
Bun.spawn(['node', '.output/server/index.mjs'], { cwd: join(repo, 'apps/web'), env: { PATH: process.env.PATH, PORT: '3000', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3012' }, stdout: 'ignore', stderr: 'ignore' });
await waitFor(async () => { const r = await fetch('http://localhost:3000/login'); if (!r.ok) throw new Error('x'); });
type Raw = Page & { send(m: string, p?: object): Promise<{ cookies?: { name: string; value: string }[] }> };
const box = execSync('docker ps -aq --filter publish=6379').toString().trim();
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const BLOCK = `Object.defineProperty(navigator, 'locks', { value: undefined }); Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('막힘', 'SecurityError'); } });`;
const open = async () => { const p = (await chrome.openPage()) as Raw; if (part !== 'plain') await p.send('Page.addScriptToEvaluateOnNewDocument', { source: BLOCK }); return p; };
const pages: Raw[] = []; for (let i = 0; i < 5; i++) pages.push(await open());
const text = async (p: Page) => String(await p.evaluate(`location.pathname + ' ' + (document.body?.innerText ?? '')`).catch(() => '')).replace(/\s+/g, ' ');
const until = async (ok: () => Promise<boolean>, ms = 15_000) => { const s = performance.now(); while (performance.now() - s < ms) { if (await ok().catch(() => false)) return Math.round(performance.now() - s); await Bun.sleep(20); } return -1; };
const go = (p: Page, to: string) => p.evaluate(`(window.__TSR_ROUTER__.navigate({ to: '${to}' }), 0)`);
const native = async (proc: string, body: object) => { const r = await fetch(`http://localhost:3012/trpc/${proc}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native' }, body: JSON.stringify(body) }); return { status: r.status, data: (await r.json()).result?.data }; };
async function signedIn(tabs: Raw[]) {
  const u = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' };
  for (const p of tabs) await p.open('about:blank'); const [a] = tabs as [Raw];
  const signed = await native('auth.signup', u); await native('x', {}).catch(() => {});
  const r = await fetch('http://localhost:3012/trpc/task.createProject', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${signed.data.accessToken}` }, body: JSON.stringify({ name: '프로젝트하나', color: 'blue' }) }); if (!r.ok) throw new Error('project');
  await a.open(`${web}/login`); await until(async () => (await text(a)).includes('가입하기'));
  const s = await a.evaluate(`fetch('${api}/trpc/auth.login', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(u)}) }).then((r) => r.status)`); if (s !== 200) throw new Error(`login ${s}`);
  for (const p of tabs) { await p.open(`${web}/settings`); if ((await until(async () => (await text(p)).includes('비밀번호 변경'))) < 0) throw new Error(`settings ${await text(p)}`); }
  await Bun.sleep(700);
}
const cookies = async (p: Raw) => ((await p.send('Network.getCookies', { urls: [api] })).cookies ?? []);
const shown = async (p: Page) => { const x = await text(p); return x.startsWith('/login') ? '로그인 화면' : x.includes('Something went wrong') ? '오류 화면' : x.includes('프로젝트하나') ? '열림' : `그대로(${x.slice(0, 30)})`; };
if (part === 'tabs' || part === 'plain') {
  for (const [name, n, stop, late] of [['평소', 2, 0, 0], ['Redis 0.9초 멈춤', 2, 900, 0], ['Redis 2.5초 멈춤', 2, 2500, 0], ['이긴 답이 1.5초 늦음', 2, 0, 1500], ['평소', 5, 0, 0], ['Redis 0.9초 멈춤', 5, 900, 0]] as const) {
    const sum: Record<string, number> = {}; const lines: string[] = [];
    for (let k = 0; k < Number(reps); k++) {
      const tabs = pages.slice(0, n); await signedIn(tabs); await tabs[0]!.deleteCookie('tooday_access', api); holdOk = late;
      if (stop) execSync(`docker pause ${box}`); log = []; t0 = performance.now(); const timer = stop ? Bun.sleep(stop).then(() => execSync(`docker unpause ${box}`)) : null;
      await Promise.all(tabs.map((p) => go(p, '/projects')));
      const took = await Promise.all(tabs.map((p) => until(async () => (await shown(p)) !== `그대로(${(await text(p)).slice(0, 30)})`, 14_000))); await timer; await Bun.sleep(1500); holdOk = 0;
      const ends = await Promise.all(tabs.map(shown)); const jar = (await cookies(tabs[0]!)).some((c) => c.name === 'tooday_refresh') ? '쿠키 남음' : '쿠키 지워짐';
      const key = `${[...ends].sort().join('+')} / ${jar}`; sum[key] = (sum[key] ?? 0) + 1; lines.push(`${took.join('/')}ms [${log.join(' ')}]`);
    }
    out(`탭 ${n}, ${name}: ${JSON.stringify(sum)} | ${lines.join(' ; ')}`);
  }
}
if (part === 'theft') for (let k = 0; k < 3; k++) {
  const [a] = pages as [Raw]; await signedIn([a]); reuse = 0;
  const stolen = (await cookies(a)).find((c) => c.name === 'tooday_refresh')!.value;
  let thief = (await native('auth.refresh', { refreshToken: stolen, refreshKey: 't'.repeat(43) })).data.refreshToken as string;
  await a.deleteCookie('tooday_access', api); log = []; t0 = performance.now(); await go(a, '/projects'); await Bun.sleep(4500); const early = await shown(a); const jar = (await cookies(a)).map((c) => c.name).join(',');
  await Bun.sleep(2000); await go(a, '/insights'); await Bun.sleep(500); await go(a, '/projects'); await Bun.sleep(3000);
  const last = await native('auth.refresh', { refreshToken: thief, refreshKey: 'u'.repeat(43) }); await Bun.sleep(300);
  out(`훔친 쪽이 먼저 갱신(유예 5초): 주인 화면 ${early}, 쿠키 [${jar}] → 유예 뒤 ${await shown(a)} | 훔친 쪽의 다음 갱신 ${last.status}, 재사용 알림 ${reuse} | 주인의 갱신 ${log.join(' ')}`);
}
await chrome.close(); process.exit(0);
