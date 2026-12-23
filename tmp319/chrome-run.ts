import { join } from 'node:path';
import { readdirSync, readFileSync } from 'node:fs';
import { startChrome, waitFor } from './chrome-lib.ts';

const repo = join(import.meta.dir, '..');
const out = (...cells: unknown[]) => console.log(`##${cells.join(' | ')}`);
const BFF = 3102;
const uuid = () => crypto.randomUUID();
const json = JSON.stringify;

function bff(origins: string[]) {
  return Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], {
    cwd: join(repo, 'apps/bff'), stdout: 'ignore', stderr: 'inherit',
    env: { PATH: process.env.PATH ?? '', DATABASE_URL: process.env.PG_TEST_URL ?? '', REDIS_URL: process.env.REDIS_TEST_URL ?? '', BFF_PORT: String(BFF), BFF_ALLOWED_ORIGINS: origins.join(','), BFF_RATE_LIMIT_SIGNUP_IP: '1000', BFF_RATE_LIMIT_LOGIN_IP: '1000' },
  });
}
const ready = (url: string) => waitFor(async () => { if (!(await fetch(url)).ok) throw new Error(url); });

function entryClosure(version: string) {
  const dir = join(repo, `apps/web/.output-${version}/public/assets`);
  const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
  return (entry: string) => {
    const seen = new Set<string>();
    const visit = (f: string) => {
      if (seen.has(f) || !files.includes(f)) return;
      seen.add(f);
      const code = readFileSync(join(dir, f), 'utf8');
      for (const m of code.matchAll(/(?:from|import)\s*["']\.\/([\w.$-]+\.js)["']/g)) visit(m[1] as string);
    };
    visit(entry);
    return { seen, all: files.length };
  };
}

const SHORTEN = `{ const st = window.setTimeout; const ct = window.clearTimeout; const real = Date.now; const base = real(); Date.now = () => base + (real() - base) * 60; const pn = performance.now.bind(performance); performance.now = () => pn() * 60; window.longTimers = []; const ids = new Map(); window.setTimeout = (f, ms, ...a) => { if (!(ms >= 60000)) return st(f, ms, ...a); const row = { min: Math.round(ms / 6000) / 10, at: Math.round((real() - base) / 100) / 10, state: 'wait', by: new Error().stack.split('\\n').slice(2, 6).map((l) => l.trim().replace(/https?:.*assets./, '').slice(0, 60)).join(' < ') }; window.longTimers.push(row); const id = st(() => { row.state = 'fired ' + Math.round((real() - base) / 100) / 10; f(...a); }, ms / 60); ids.set(id, row); return id; }; window.clearTimeout = (id) => { const row = ids.get(id); if (row && row.state === 'wait') row.state = 'cleared ' + Math.round((real() - base) / 100) / 10; ct(id); }; }`;

async function session(version: string, webPort: number, hosts: { web: string; api: string }, shorten: boolean) {
  const web = `http://${hosts.web}:${webPort}`;
  const api = `http://${hosts.api}:${BFF}`;
  const server = Bun.spawn(['node', 'server/index.mjs'], { cwd: join(repo, `apps/web/.output-${version}`), stdout: 'ignore', stderr: 'ignore', env: { PATH: process.env.PATH ?? '', PORT: String(webPort), BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: `http://localhost:${BFF}` } });
  await ready(`http://localhost:${webPort}/login`);
  const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
  const page = await chrome.openPage();
  if (shorten) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: SHORTEN });
  await page.send('Network.enable');
  const call = (procedure: string, input: object) => page.evaluate(`fetch('${api}/trpc/${procedure}', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: ${json(json(input))} }).then(async (r) => ({ status: r.status, body: r.ok ? '' : await r.text() }))`) as Promise<{ status: number; body: string }>;
  const must = async (procedure: string, input: object) => { const r = await call(procedure, input); if (r.status !== 200) throw new Error(`${procedure} ${r.status} ${r.body}`); };
  const has = (text: string, ms = 20_000) => waitFor(async () => { const s = await page.read(); if (!s.text.includes(text)) throw new Error(`${text} 없음: ${s.path} ${s.text.slice(0, 200)}`); return s; }, ms);
  const done = async () => /(\d+\/\d+) 완료/.exec((await page.read()).text)?.[1];
  await page.open(`${web}/login`);
  await has('가입하기');
  await must('auth.signup', { email: `${uuid()}@tooday.app`, password: uuid(), name: '하나' });
  const projectId = uuid();
  const today = new Date().toISOString().slice(0, 10);
  const tasks = [uuid(), uuid(), uuid()];
  await must('task.createProject', { id: projectId, name: '앱', color: 'blue' });
  for (const id of tasks) await must('task.create', { id, title: '업무', projectId, date: today, startAt: '09:00', durationMin: 30 });
  const finish = (i: number) => must('task.update', { id: tasks[i], patch: { status: 'done' } });
  const undo = (i: number) => must('task.update', { id: tasks[i], patch: { status: 'todo' } });
  return { web, api, page, has, done, finish, undo, async close() { await chrome.close(); server.kill(); await server.exited; } };
}

const SAME = { web: 'localhost', api: 'localhost' };
const APART = { web: 'app.tooday.test', api: 'api.tooday.test' };
const origins = ['http://localhost:3201', 'http://localhost:3202', 'http://app.tooday.test:3201', 'http://app.tooday.test:3202'];
const PORT = { main: 3201, pr: 3202 } as const;
let backend = bff(origins);
await ready(`http://localhost:${BFF}/ready`);

async function beforePaint(version: 'main' | 'pr') {
  const s = await session(version, PORT[version], SAME, false);
  const closure = entryClosure(version);
  for (let round = 0; round < 3; round++) {
    await s.undo(0).catch(() => {});
    const html = await (await fetch(`${s.web}/login`)).text();
    const entry = /import\(["']\/assets\/([\w.$-]+\.js)["']\)/.exec(html)?.[1] ?? /src=["']\/assets\/([\w.$-]+\.js)["']/.exec(html)?.[1] ?? '';
    const { seen, all } = closure(entry);
    const held: string[] = [];
    let holding = true;
    await s.page.send('Fetch.enable', { patterns: [{ urlPattern: '*/assets/*.js' }] });
    let sse = false; let changes = 0;
    const stop = s.page.listen((method, p) => {
      if (method === 'Fetch.requestPaused') {
        const file = new URL(p.request.url).pathname.split('/').at(-1) ?? '';
        if (!holding || seen.has(file)) void s.page.send('Fetch.continueRequest', { requestId: p.requestId });
        else held.push(p.requestId);
      }
      if (method === 'Network.requestWillBeSent' && /sync|events/.test(p.request.url) && !p.request.url.includes('.js')) sse = true;
      if (method === 'Network.responseReceived' && p.response.url.includes('task.changes')) changes += 1;
    });
    await s.page.open(`${s.web}/projects`);
    const connected = await waitFor(async () => { if (changes < 1) throw new Error(`no changes; held ${held.length}`); return true; }, 8000).catch((e) => String(e));
    const c0 = changes;
    await Bun.sleep(300);
    await s.finish(0);
    await waitFor(async () => { if (changes <= c0) throw new Error('no delta'); }, 5000).catch(() => {});
    await Bun.sleep(200);
    const beforeRelease = await s.done();
    holding = false;
    for (const requestId of held) await s.page.send('Fetch.continueRequest', { requestId });
    await Bun.sleep(2500);
    const seenTexts = (await s.page.read()).seen.map((t) => /(\d+\/\d+) 완료/.exec(t)?.[1]);
    out('처음 그리기 전 변경', version, `진입 묶음 ${seen.size}/${all}`, `붙잡은 청크 ${held.length}`, `이어짐 ${connected} SSE ${sse} 델타 ${changes}`, `놓기 전 ${beforeRelease}`, `끝 ${await s.done()}`, `본 값 ${[...new Set(seenTexts)].join('→')}`);
    stop();
    await s.page.send('Fetch.disable');
  }
  await s.close();
}

type Outage = '없음' | '집계만 503' | '서버 꺼짐' | '1.5초 멈춤' | '서버 꺼졌다 바로 켜짐';
async function comeBack(version: 'main' | 'pr', outage: Outage, hosts = SAME, awayMs = 12_000, fast = true) {
  const s = await session(version, PORT[version], hosts, fast);
  await s.page.open(`${s.web}/projects`);
  await s.has('0/3 완료');
  await Bun.sleep(1500);
  await s.page.press('오늘');
  await waitFor(async () => { const r = await s.page.read(); if (r.path !== '/today') throw new Error(r.path); });
  await s.finish(0);
  const clock0 = Number(await s.page.evaluate('Date.now()'));
  await Bun.sleep(awayMs);
  const away = Math.round((Number(await s.page.evaluate('Date.now()')) - clock0) / 6000) / 10;
  let reads = 0; let fail = outage === '집계만 503';
  const stop = s.page.listen((method, p) => {
    if (method === 'Network.requestWillBeSent' && p.request.url.includes('task.projects') && p.request.method === 'GET') reads += 1;
    if (method !== 'Fetch.requestPaused') return;
    if (fail) void s.page.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 503, responseHeaders: [{ name: 'Access-Control-Allow-Origin', value: s.web }, { name: 'Access-Control-Allow-Credentials', value: 'true' }, { name: 'content-type', value: 'application/json' }], body: btoa('{"error":{"message":"x","code":-32603,"data":{"code":"SERVICE_UNAVAILABLE","httpStatus":503}}}') });
    else void s.page.send('Fetch.continueRequest', { requestId: p.requestId });
  });
  if (fail) await s.page.send('Fetch.enable', { patterns: [{ urlPattern: '*task.projects*' }] });
  if (outage === '서버 꺼짐' || outage === '서버 꺼졌다 바로 켜짐') { backend.kill('SIGKILL'); await backend.exited; }
  if (outage === '1.5초 멈춤') { backend.kill('SIGSTOP'); setTimeout(() => backend.kill('SIGCONT'), 1500); }
  const view = async () => { const r = await s.page.read(); return `${r.path} ${/(\d+\/\d+) 완료/.exec(r.text)?.[1] ?? json(r.text.replace(/\s+/g, ' ').slice(0, 70))}`; };
  const t0 = Date.now();
  await s.page.press('프로젝트');
  if (outage === '서버 꺼졌다 바로 켜짐') backend = bff(origins);
  await Bun.sleep(outage === '1.5초 멈춤' ? 6000 : 4000);
  const during = await view();
  fail = false;
  if (outage === '서버 꺼짐') backend = bff(origins);
  await ready(`http://localhost:${BFF}/ready`);
  await Bun.sleep(3000);
  const alone = await view();
  await s.page.evaluate('history.back()');
  await Bun.sleep(1500);
  const backAt = await view();
  await s.page.press('프로젝트').catch(() => {});
  await Bun.sleep(3000);
  out('돌아옴', hosts === APART ? '호스트 다름(운영)' : '호스트 같음', version, outage, `화면 시계로 ${away}분`, `장애 중 ${during}`, `살아난 뒤 그대로 ${alone}`, `뒤로 ${backAt.slice(0, 40)}`, `다시 엶 ${await view()}`, `집계 요청 ${reads}`, `${Date.now() - t0}ms`);
  stop();
  await s.close();
}

async function deletedCookie(leaveFirst: boolean) {
  const s = await session('pr', PORT.pr, SAME, false);
  let back = 0; let backLater = 0; const after: Record<string, number> = {};
  const N = 15;
  for (let i = 0; i < N; i++) {
    await s.page.open(`${s.web}/projects`);
    await s.has('인사이트');
    if (leaveFirst) await s.page.open('about:blank');
    let on = false;
    const stop = s.page.listen((method, p) => {
      if (on && method === 'Network.responseReceived' && /trpc|sync/.test(p.response.url)) { const k = `${new URL(p.response.url).pathname} ${p.response.status}`; after[k] = (after[k] ?? 0) + 1; }
    });
    on = true;
    await s.page.deleteCookie('tooday_access', s.api);
    if ((await s.page.cookieNames(s.api)).includes('tooday_access')) back += 1;
    await Bun.sleep(400);
    if ((await s.page.cookieNames(s.api)).includes('tooday_access')) backLater += 1;
    stop();
  }
  out('쿠키를 지운 뒤', leaveFirst ? '화면을 먼저 떠남' : '화면을 둔 채', `바로 보니 되살아남 ${back}/${N}`, `0.4초 뒤 ${backLater}/${N}`, json(after));
  await s.close();
}

async function step(name: string, run: () => Promise<void>) {
  try { await run(); } catch (error) { out('실패', name, String(error).slice(0, 400)); }
}
const v = process.argv[2] as 'main' | 'pr';
for (const o of ['없음', '집계만 503', '서버 꺼짐', '1.5초 멈춤', '서버 꺼졌다 바로 켜짐'] as const) await step(`${o} ${v}`, () => comeBack(v, o));
await step(`apart ${v}`, () => comeBack(v, '없음', APART));
await step(`apart ${v} 503`, () => comeBack(v, '집계만 503', APART));
backend.kill();
process.exit(0);
