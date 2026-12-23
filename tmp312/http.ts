import { $ } from 'bun';
const SERVERS = { old: 'http://localhost:3003', new: 'http://localhost:3002' } as const;
type Which = keyof typeof SERVERS;
type Mode = 'web' | 'native';
const ORIGIN = 'http://localhost:3000';
const PASS = 'tooday-pass-123';
const QUERIES = new Set(['auth.getCurrentUser', 'pub.appConfig', 'task.snapshot', 'task.range', 'task.byId', 'task.changes', 'task.projects', 'task.insights', 'task.project']);
const tag = (id: string) => id.slice(-8);
const uuid = () => crypto.randomUUID();
const say = (...a: unknown[]) => console.log(...a);

class Client {
  jar = new Map<string, string>();
  access = ''; refresh = ''; user = { id: '' }; email = `${uuid()}@example.com`;
  constructor(readonly which: Which, readonly mode: Mode) {}
  headers(): Record<string, string> {
    return this.mode === 'web'
      ? { Origin: ORIGIN, 'Content-Type': 'application/json', Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') }
      : { 'X-Client': 'native', 'Content-Type': 'application/json', ...(this.access ? { Authorization: `Bearer ${this.access}` } : {}) };
  }
  async raw(path: string, init: RequestInit = {}) {
    const res = await fetch(SERVERS[this.which] + path, { ...init, headers: this.headers() });
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split(';'); const i = pair!.indexOf('=');
      if (attrs.some((a) => /max-age=0/i.test(a))) this.jar.delete(pair!.slice(0, i)); else this.jar.set(pair!.slice(0, i), pair!.slice(i + 1));
    }
    return res;
  }
  async call(proc: string, input?: object, query = '') {
    const isQuery = QUERIES.has(proc);
    const q = [isQuery && input ? `input=${encodeURIComponent(JSON.stringify(input))}` : '', query].filter(Boolean).join('&');
    const res = await this.raw(`/trpc/${proc}${q ? `?${q}` : ''}`, isQuery ? {} : { method: 'POST', body: JSON.stringify(input ?? {}) });
    const text = await res.text();
    let body: any = null; try { body = JSON.parse(text); } catch {}
    const data = body?.result?.data;
    if (data?.accessToken) { this.access = data.accessToken; this.refresh = data.refreshToken; }
    if (data?.tokens) { this.access = data.tokens.accessToken; this.refresh = data.tokens.refreshToken; }
    if (data?.user?.id) this.user = data.user;
    const clean = text.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'UUID').replace(/"(accessToken|refreshToken|email)":"[^"]*"/g, '"$1":"…"').replace(/"stack":"(?:[^"\\]|\\.)*"/g, '"stack":"…"');
    return { status: res.status, appCode: body?.error?.data?.appCode, data, clean, head: `${res.headers.get('cache-control')}|${res.headers.get('retry-after')}|${res.headers.getSetCookie().map((c) => c.replace(/=[^;]*/, '')).join(',')}` };
  }
  signup() { return this.call('auth.signup', { email: this.email, password: PASS, name: '사람' }); }
  async sse(query = '', ms = 1200) {
    const stop = new AbortController(); const t = setTimeout(() => stop.abort(), ms); let text = ''; const at = performance.now(); let closed = 'cut';
    const res = await fetch(`${SERVERS[this.which]}/sync/events${query ? `?${query}` : ''}`, { headers: this.headers(), signal: stop.signal });
    try { for await (const chunk of res.body as any) text += new TextDecoder().decode(chunk); closed = 'server'; } catch {}
    clearTimeout(t);
    return { status: res.status, closed, ms: Math.round(performance.now() - at), text: text.replace(/retry: \d+/, 'retry: N'), type: res.headers.get('content-type'), cache: res.headers.get('cache-control'), cors: res.headers.get('access-control-allow-origin') };
  }
}

const RANGE = { from: '2026-12-20', to: '2026-12-27' };
const task = () => ({ id: uuid(), title: '회의', projectId: null, date: '2026-12-23', startAt: '09:00', durationMin: 30 });
async function walk(which: Which, mode: Mode, stated: 'none' | 'same') {
  const c = new Client(which, mode); const out: string[] = [];
  const q = () => (stated === 'same' ? `account=${tag(c.user.id)}` : '');
  const add = async (name: string, input?: object, query = q()) => { const r = await c.call(name, input, query); out.push(`${name} ${r.status} ${r.head} ${r.clean}`); return r; };
  const refreshInput = () => (mode === 'native' ? { refreshToken: c.refresh } : {});
  await add('auth.getCurrentUser', undefined, ''); await add('task.projects', undefined, '');
  await add('auth.signup', { email: c.email, password: PASS, name: '사람' }, '');
  const p = { id: uuid(), name: '앱', color: 'blue' }; const t = { ...task(), projectId: p.id };
  await add('task.createProject', p); await add('task.create', t); await add('task.create', t); await add('task.create', task());
  await add('task.create', { title: '' });
  await add('task.update', { id: t.id, patch: { title: '고침', status: 'done' } }); await add('task.byId', { id: t.id }); await add('task.byId', { id: uuid() });
  await add('task.range', RANGE); await add('task.snapshot', { kind: 'range', ...RANGE }); await add('task.snapshot', { kind: 'projects' });
  await add('task.changes', { cursor: 0 }); await add('task.projects'); await add('task.project', { projectId: p.id });
  await add('task.insights', { today: '2026-12-24', days: 7 }); await add('task.delete', { id: t.id }); await add('task.changes', { cursor: 0 });
  await add('pub.appConfig'); await add('auth.getCurrentUser');
  { const s = await c.sse(q()); out.push(`sse ${s.status} ${s.closed} ${s.type} ${s.cache} ${s.cors} ${JSON.stringify(s.text)}`); }
  { const r = await c.raw(`/trpc/task.projects,auth.getCurrentUser?batch=1&input=%7B%7D${q() ? `&${q()}` : ''}`); out.push(`batch ${r.status} ${(await r.text()).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'UUID').replace(/"email":"[^"]*"/g, '')}`); }
  await add('auth.refresh', refreshInput()); await add('auth.changePassword', { currentPassword: 'wrong-pass-999', newPassword: 'tooday-pass-456' });
  await add('auth.changePassword', { currentPassword: PASS, newPassword: 'tooday-pass-456' }); await add('auth.getCurrentUser');
  await add('auth.logout', refreshInput()); await add('auth.getCurrentUser'); await add('task.projects'); await add('auth.refresh', refreshInput());
  await add('auth.login', { email: c.email, password: 'wrong-pass-999' }); await add('auth.login', { email: c.email, password: 'tooday-pass-456' });
  await add('auth.logoutAll'); await add('task.projects'); await add('auth.login', { email: c.email, password: 'tooday-pass-456' });
  await add('auth.deleteAccount', { password: 'tooday-pass-456' }); await add('auth.login', { email: c.email, password: 'tooday-pass-456' });
  return out;
}

say('### 1. main과 같은가');
for (const mode of ['web', 'native'] as const) {
  const base = await walk('old', mode, 'none');
  for (const [which, stated] of [['new', 'none'], ['new', 'same'], ['old', 'same']] as const) {
    const got = await walk(which, mode, stated);
    const diff = got.flatMap((l, i) => (l === base[i] ? [] : [`   - ${base[i]?.slice(0, 260)}\n   + ${l.slice(0, 260)}`]));
    say(`${mode} main/밝히지 않음 대 ${which}/${stated}: ${got.length}개 가운데 다른 것 ${diff.length}`); if (diff.length) say(diff.join('\n'));
  }
  if (mode === 'web') say(base.map((l) => '   ' + l.slice(0, 110)).join('\n'));
}

const pg = (await $`docker ps -q --filter publish=5432`.text()).trim(); const redis = (await $`docker ps -q --filter publish=6379`.text()).trim();
const dump = async () => Bun.hash(await $`docker exec ${pg} pg_dump -U postgres -d tooday_test --data-only --inserts`.text().then((s) => s.split('\n').filter((l) => l.startsWith('INSERT')).sort().join('\n')));

say('### 2. 다른 계정: 쿠키와 Bearer, 올바른 입력');
for (const mode of ['web', 'native'] as const) {
  const [a, b] = [new Client('new', mode), new Client('new', mode)]; await a.signup(); await b.signup();
  const p = { id: uuid(), name: '앱', color: 'blue' }; const t = task(); await b.call('task.createProject', p); await b.call('task.create', t);
  const before = await dump(); const other = `account=${tag(a.user.id)}`;
  const calls: [string, object?][] = [['task.snapshot', { kind: 'projects' }], ['task.range', RANGE], ['task.byId', { id: t.id }], ['task.changes', { cursor: 0 }], ['task.projects'], ['task.project', { projectId: p.id }], ['task.insights', { today: '2026-12-24', days: 7 }], ['task.create', task()], ['task.create', t], ['task.create', { title: '' }], ['task.update', { id: t.id, patch: { title: 'x' } }], ['task.delete', { id: t.id }], ['task.createProject', { ...p, id: uuid() }], ['auth.changePassword', { currentPassword: PASS, newPassword: 'tooday-pass-456' }], ['auth.logoutAll'], ['auth.deleteAccount', { password: PASS }]];
  const got = []; for (const [n, i] of calls) { const r = await b.call(n, i, other); got.push(`${r.status} ${r.appCode} data=${r.data === undefined ? '없음' : '있음'} ${r.head}`); }
  say(mode, calls.length, '개:', [...new Set(got)].join(' / '), '| DB 그대로:', before === (await dump()));
  say('  예시 본문', (await b.call('task.create', task(), other)).clean.slice(0, 300));
  const s = await b.sse(other); say('  SSE', JSON.stringify(s));
  const batchGet = await b.raw(`/trpc/task.projects,auth.getCurrentUser,task.changes?batch=1&input=${encodeURIComponent('{"2":{"cursor":0}}')}&${other}`); say('  배치 조회', batchGet.status, JSON.stringify(((await batchGet.json()) as any[]).map((x) => x.error?.data.appCode ?? 'ok')));
  const batchPost = await b.raw(`/trpc/task.create,task.createProject?batch=1&${other}`, { method: 'POST', body: JSON.stringify({ 0: task(), 1: { ...p, id: uuid() } }) }); say('  배치 쓰기', batchPost.status, JSON.stringify(((await batchPost.json()) as any[]).map((x) => x.error?.data.appCode ?? 'ok')), '| DB 그대로:', before === (await dump()));
  for (const [path, init] of [['/trpc/task.projects', { method: 'POST', body: '{}' }], ['/trpc/task.create', {}], ['/trpc/task.projects/', {}], ['/trpc//task.projects', {}], ['/sync/events/', {}], ['/sync/events', { method: 'HEAD' }]] as [string, RequestInit][]) { const r = await b.raw(`${path}?${other}`, init); say('  ', init.method ?? 'GET', path, r.status, (await r.text()).slice(0, 90)); }
  const [A, B] = [tag(a.user.id), tag(b.user.id)];
  say('### 3. 이상한 값', mode);
  const odd: Record<string, string> = { '맞음': `account=${B}`, '맞음,다름': `account=${B}&account=${A}`, '다름,맞음': `account=${A}&account=${B}`, '이름만': 'account', '빈 값': 'account=', '%': 'account=%', '%zz': 'account=%zz', '맞음+공백': `account=${B}%20`, '맞음+': `account=${B}+`, '대문자 값': `account=${B.toUpperCase()}`, '맞음을 %로': `account=${[...B].map((ch) => '%' + ch.charCodeAt(0).toString(16)).join('')}`, '이름을 %로, 다름': `%61ccount=${A}`, '이름을 %로, 맞음': `%61ccount=${B}`, '이름 %로 다름, 맞음': `%61ccount=${A}&account=${B}`, '맞음, 이름 %로 다름': `account=${B}&%61ccount=${A}`, '이름 대문자': `ACCOUNT=${A}`, '대괄호': `account[]=${A}`, 'accountx': `accountx=${A}`, '전체 id': `account=${b.user.id}`, 'null 바이트': `account=${B}%00`, '4KB': `account=${'a'.repeat(4096)}`, '12KB': `account=${'a'.repeat(12000)}`, '20KB': `account=${'a'.repeat(20000)}` };
  for (const [name, q] of Object.entries(odd)) {
    const g = await b.call('task.projects', undefined, q); const m = await b.call('task.create', task(), q); const e = await b.sse(q, 400).catch((x) => ({ status: 'ERR', text: String(x) })); const o = new Client('old', mode); o.jar = b.jar; o.access = b.access; const og = await o.call('task.projects', undefined, q);
    say(`   ${name}: 조회 ${g.status} ${g.appCode ?? ''} | 쓰기 ${m.status} ${m.appCode ?? ''} | SSE ${e.status} ${/event: (\S+)/.exec(e.text)?.[1] ?? ''} | main 조회 ${og.status}`);
  }
  say('### 4. 공개·세션 프로시저에 다른 계정', mode);
  for (const [n, i] of [['pub.appConfig'], ['auth.getCurrentUser'], ['auth.refresh', mode === 'native' ? { refreshToken: b.refresh } : {}], ['auth.login', { email: b.email, password: PASS }], ['auth.signup', { email: `${uuid()}@example.com`, password: PASS, name: 'x' }]] as [string, object?][]) { const c = new Client('new', mode); c.jar = new Map(b.jar); c.access = b.access; const r = await c.call(n, i, other); say('  ', n, r.status, r.appCode ?? '', r.head); if (n === 'auth.refresh') { b.jar = c.jar; b.access = c.access; b.refresh = c.refresh; } }
  const out = await b.call('auth.logout', mode === 'native' ? { refreshToken: b.refresh } : {}, other); say('   auth.logout', out.status, out.head);
  const copy = new Client('new', mode); copy.jar = b.jar; copy.access = b.access; say('   로그아웃 뒤 다른 계정으로 조회', (await copy.call('task.projects', undefined, other)).status);
}

say('### 5. 이미 열린 SSE: A가 연 뒤 로그아웃하고 B로 로그인');
{
  const a = new Client('new', 'web'); await a.signup(); const b = new Client('new', 'web'); await b.signup();
  const open = a.sse(`account=${tag(a.user.id)}`, 40000); await Bun.sleep(500);
  const stream = new Client('new', 'web'); stream.jar = new Map(a.jar); await stream.call('auth.logout'); await b.call('task.create', task());
  const s = await open; say('   ', s.closed, s.ms, JSON.stringify(s.text));
}

say('### 6. 순서: 세션을 확인하지 못함(Redis 멈춤), 세션 없음, 폐기됨');
{
  const mk = async (w: Which) => { const c = new Client(w, 'web'); await c.signup(); return c; };
  const n = await mk('new'); const o = await mk('old'); const garbage = new Client('new', 'web'); for (const k of n.jar.keys()) garbage.jar.set(k, 'x.y.z');
  const q = 'account=00000000';
  say('   쿠키 없음', (await new Client('new', 'web').call('task.projects', undefined, q)).status, '| 못 읽는 쿠키', (await garbage.call('task.projects', undefined, q)).status, (await garbage.sse(q, 500)).status);
  await $`docker pause ${redis}`.quiet();
  try {
    const time = async (name: string, f: () => Promise<{ status: number; appCode?: string }>) => { const t = performance.now(); const r = await f(); return `${name} ${r.status} ${r.appCode ?? ''} ${((performance.now() - t) / 1000).toFixed(1)}초`; };
    say('   ' + (await Promise.all([time('main 조회', () => o.call('task.projects')), time('조회/없음', () => n.call('task.projects')), time('조회/다름', () => n.call('task.projects', undefined, q)), time('쓰기/다름', () => n.call('task.create', task(), q)), time('main SSE', () => o.sse('', 9000)), time('SSE/다름', () => n.sse(q, 9000)), time('사용자 확인/다름', () => n.call('auth.getCurrentUser', undefined, q))])).join('\n   '));
  } finally { await $`docker unpause ${redis}`.quiet(); }
}

say('### 7. BFF 로그에 표시가 남는가');
const log = await Bun.file('/tmp/bff-new.log').text();
say('   줄', log.split('\n').length, "| 'account=' 든 줄", (log.match(/account=/g) ?? []).length, '| 409 줄 수', (log.match(/"status":409/g) ?? []).length, '| 409 예시', log.split('\n').find((l) => l.includes('"status":409'))?.slice(0, 300));
say('   경고와 오류', [...new Set(log.split('\n').filter((l) => /"level":"(warn|error)"/.test(l)).map((l) => l.replace(/[0-9a-f-]{36}|\d+/g, 'N').slice(0, 220)))].join('\n   '));
process.exit(0);
