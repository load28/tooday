import { join } from 'node:path';
import { SQL } from 'bun';
import { startChrome, waitFor } from '../scripts/chrome.ts';
const repo = join(import.meta.dir, '..');
const [webHost = 'localhost', apiHost = 'localhost'] = process.argv.slice(2);
const web = `http://${webHost}:3000`, api = `http://${apiHost}:3002`;
const blocked = new Set<string>();
const log: string[] = [];
let held: Promise<void> | undefined;
const name = (u: URL) => u.pathname.replace('/trpc/', '') + (/"kind":"(\w+)"/.exec(u.searchParams.get('input') ?? '')?.[1] ?? '').replace(/^(.+)$/, '($1)');
Bun.serve({ port: 3002, idleTimeout: 255, async fetch(req) {
  const u = new URL(req.url); const cors = { 'access-control-allow-origin': web, 'access-control-allow-credentials': 'true' };
  const n = name(u);
  if (req.method !== 'OPTIONS') { log.push(blocked.has(n) ? `${n}✗` : n); if (blocked.has(n)) return new Response('{}', { status: 503, headers: cors }); }
  const r = await fetch(`http://localhost:3012${u.pathname}${u.search}`, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : await req.arrayBuffer(), redirect: 'manual', signal: req.signal, decompress: false } as RequestInit).catch(() => undefined);
  if (!r) return new Response(null, { status: 502, headers: cors });
  if (n === 'task.update' && req.method === 'POST' && held && !req.headers.get('x-other')) { const body = await r.arrayBuffer(); await held; return new Response(body, { status: r.status, headers: r.headers }); }
  return new Response(r.body, { status: r.status, headers: r.headers });
} });
const bff = Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: join(repo, 'apps/bff'), env: { PATH: process.env.PATH, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3012', BFF_ALLOWED_ORIGINS: web }, stdout: 'ignore', stderr: 'inherit' });
await waitFor(async () => { const r = await fetch('http://localhost:3012/ready'); if (!r.ok) throw new Error('x'); });
const server = Bun.spawn(['node', '.output/server/index.mjs'], { cwd: join(repo, 'apps/web'), env: { PATH: process.env.PATH, PORT: '3000', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: 'http://localhost:3002' }, stdout: 'ignore', stderr: 'ignore' });
await waitFor(async () => { const r = await fetch('http://localhost:3000/login'); if (!r.ok) throw new Error('x'); });
const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
const sql = new SQL(process.env.PG_TEST_URL!);
const redis = new Bun.RedisClient(process.env.REDIS_TEST_URL!);
const page = await chrome.openPage();
const text = async () => (await page.read()).text.replace(/\s+/g, ' ').trim();
const has = async (t: string, ms = 6000) => { try { await waitFor(async () => { if (!(await text()).includes(t)) throw new Error('no'); }, ms); return true; } catch { return false; } };
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
let session: { cookie: string };
const other = async (proc: string, body: object) => { const r = await fetch(`http://localhost:3012/trpc/${proc}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: web, cookie: session.cookie }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${proc} ${r.status} ${await r.text()}`); return r; };
const task = (title: string, date: string, projectId: string | null) => ({ id: crypto.randomUUID(), title, date, projectId, startAt: '09:00', durationMin: 30 });
const go = (to: string, params: object = {}) => page.evaluate(`(window.__TSR_ROUTER__.navigate({ to: '${to}', params: ${JSON.stringify(params)} }), 0)`);
const click = (label: string) => page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === '${label}' && !x.disabled); if (!b) return '단추 없음'; b.click(); return '누름'; })()`);
/** 다른 기기가 지운 표식을 서버가 30일 뒤 정리한 것과 같은 상태로 만든다(tombstone 정리의 SQL과 같은 일). */
const prune = () => sql`with gone as (delete from tasks where deleted_at is not null returning user_id, sync_seq) update users u set sync_pruned_seq = greatest(u.sync_pruned_seq, m.seq) from (select user_id, max(sync_seq) seq from gone group by user_id) m where m.user_id = u.id`;
async function fresh() {
  await redis.send('FLUSHALL', []); blocked.clear(); held = undefined;
  const user = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' };
  await page.open(`${web}/login`); await has('가입하기');
  const status = await page.evaluate(`fetch('${api}/trpc/auth.signup', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(user)}) }).then((r) => r.status)`);
  if (status !== 200) console.log('가입 실패', status);
  const login = await fetch('http://localhost:3012/trpc/auth.login', { method: 'POST', headers: { 'content-type': 'application/json', origin: web }, body: JSON.stringify({ email: user.email, password: user.password }) });
  session = { cookie: login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
  const projectId = crypto.randomUUID(); await other('task.createProject', { id: projectId, name: '앱', color: 'blue' });
  return projectId;
}
const today = day(0);
const count = (n: string) => log.filter((x) => x === n).length;
console.log(`### web=${webHost} api=${apiHost} ${today}`);
{
  const projectId = await fresh(); const t = task('지울 업무', day(-40), projectId);
  await page.open(`${web}/today`); await has('남은', 8000); await Bun.sleep(1500);
  blocked.add('task.snapshot(project)'); await go('/projects/$projectId', { projectId }); const failed = await has('Something went wrong');
  await other('task.create', t); await Bun.sleep(1500); blocked.clear();
  await page.evaluate('history.back()'); await Bun.sleep(800);
  blocked.add('task.changes'); await other('task.delete', { id: t.id }); await prune(); await Bun.sleep(300); blocked.clear(); log.length = 0; await Bun.sleep(9000);
  const again = `다시 맞춤 ${count('task.snapshot(range)')}번`;
  await go('/projects/$projectId', { projectId }); await Bun.sleep(2500);
  console.log(`1. 못 받은 프로젝트의 지워진 업무 | 처음 열기 실패 ${failed} | ${again} | 다시 열었을 때 지운 업무가 보임: ${await has('지울 업무', 300)} | ${(await text()).slice(0, 80)}`);
}
{
  const projectId = await fresh(); const t = task('밀린 업무', day(-1), projectId); await other('task.create', t);
  await page.open(`${web}/today`); await Bun.sleep(2500); await go('/insights'); const listed = await has('밀린 업무');
  blocked.add('task.changes'); blocked.add('task.insights'); await other('task.delete', { id: t.id }); await prune(); await Bun.sleep(300);
  blocked.delete('task.changes'); log.length = 0; await Bun.sleep(9000);
  const again = `다시 맞춤 ${count('task.snapshot(range)')}번`; const still = await has('밀린 업무', 300);
  const pressed = await click('완료로 표시'); await Bun.sleep(1500); const notice = await page.evaluate(`document.querySelector('[role=alert]')?.innerText ?? '없음'`);
  await go('/projects/$projectId', { projectId }); await Bun.sleep(2500);
  console.log(`2. 화면이 넘긴 지워진 업무 | 목록에 있었음 ${listed}, ${again}, 그 뒤에도 목록에 있음 ${still} | ${pressed}, 알림 "${notice}" | 프로젝트 화면에 지운 업무가 보임: ${await has('밀린 업무', 300)} | ${(await text()).slice(0, 80)}`);
}
{
  const projectId = await fresh(); const t = task('옮긴 업무', today, projectId); await other('task.create', t);
  await page.open(`${web}/today`); const shown = await has('옮긴 업무'); await Bun.sleep(1500);
  blocked.add('task.changes'); await other('task.update', { id: t.id, patch: { projectId: null } });
  await go('/projects/$projectId', { projectId }); await Bun.sleep(2000); await go('/today'); await Bun.sleep(1500);
  const during = await has('옮긴 업무', 300); blocked.clear(); await Bun.sleep(9000);
  console.log(`3. 다른 범위에 살아 있는 업무 | 처음 ${shown} | 델타가 막힌 동안 오늘에 보임: ${during} | 델타가 온 뒤: ${await has('옮긴 업무', 300)}`);
}
for (const outage of [false, true]) {
  await fresh(); const t = task('늦은 답', today, null); await other('task.create', t);
  await page.open(`${web}/today`); const shown = await has('늦은 답'); await Bun.sleep(1500);
  let release!: () => void; held = new Promise<void>((ok) => { release = ok; });
  blocked.add('task.changes'); const pressed = await click('완료 토글'); await Bun.sleep(700);
  if (!outage) await other('task.delete', { id: t.id }); else { const x = task('다른 업무', day(-40), null); await other('task.create', x); await other('task.delete', { id: x.id }); }
  await prune(); await Bun.sleep(300); blocked.delete('task.changes'); log.length = 0; await Bun.sleep(9000);
  const again = `다시 맞춤 ${count('task.snapshot(range)')}번`;
  if (outage) blocked.add('task.snapshot(task)');
  release(); held = undefined; await Bun.sleep(outage ? 1500 : 3000);
  const after = await has('늦은 답', 300); const done = await page.evaluate(`document.querySelector('[aria-label="완료 토글"]')?.getAttribute('aria-pressed') ?? document.querySelector('[aria-label="완료 토글"]')?.getAttribute('aria-checked') ?? '?'`);
  const failedReads = count('task.snapshot(task)✗'); blocked.clear(); await Bun.sleep(6000);
  console.log(outage
    ? `5. 다시 읽지 못하는 동안 | 처음 ${shown}, ${pressed}, ${again} | 다시 읽기 실패 ${failedReads}번 | 업무 보임 ${after}, 완료 ${done} | 풀린 뒤 보임 ${await has('늦은 답', 300)}, 다시 읽기 ${count('task.snapshot(task)')}번`
    : `4. 늦게 온 답의 지워진 업무 | 처음 ${shown}, ${pressed}, ${again} | 답이 온 뒤 지운 업무가 보임: ${after} | 6초 뒤: ${await has('늦은 답', 300)} | 다시 읽기 ${count('task.snapshot(task)')}번`);
}
console.log('화면 오류', JSON.stringify((await page.read()).errors.slice(0, 3)));
await chrome.close(); server.kill(); bff.kill(); process.exit(0);
