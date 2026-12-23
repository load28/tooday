import { randomUUID } from 'node:crypto';

const db = process.env.LIVE_DB as string;
const port = 4101;
const env = { ...process.env, DATABASE_URL: db, REDIS_URL: 'redis://127.0.0.1:6379', BFF_PORT: String(port), BFF_TRUSTED_PROXY_HOPS: '1', BFF_MIGRATE_ON_BOOT: 'true', BFF_LOG_FORMAT: 'json' };
const child = Bun.spawn(['bun', 'src/index.ts'], { cwd: 'apps/bff', env, stdout: Bun.file('/tmp/bff.log'), stderr: Bun.file('/tmp/bff.err') });
const sql = new Bun.SQL(db);
for (let i = 0; i < 100; i += 1) {
  if (await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok, () => false)) break;
  await Bun.sleep(200);
}
let n = 1;
const nextIp = () => { n += 1; return `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`; };
type Person = { email: string; password: string; name: string; signupKey?: string };
const seen: string[] = [];
const id = () => { const v = randomUUID(); seen.push(v); return v; };
const person = (name: string): Person => ({ email: `${name}-${randomUUID().slice(0, 8)}@tooday.app`, password: 'first-pass-phrase', name, signupKey: id() });
async function call(path: string, input: unknown, { ip = nextIp(), token = '' } = {}) {
  const started = performance.now();
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-Client': 'native', 'X-Forwarded-For': ip };
  if (token) headers.Authorization = `Bearer ${token}`;
  const get = path === 'auth.getCurrentUser';
  const res = await fetch(`http://127.0.0.1:${port}/trpc/${path}`, { method: get ? 'GET' : 'POST', headers, body: get ? undefined : JSON.stringify(input) });
  const text = await res.text();
  const json = JSON.parse(text);
  const data = json.result?.data ?? {};
  return { status: res.status, code: json.error?.data?.appCode ?? null, user: data.user?.id as string | undefined, name: data.user?.name, token: (data.accessToken ?? data.tokens?.accessToken) as string, ms: performance.now() - started, text, cookies: res.headers.getSetCookie().length };
}
const show = (label: string, value: unknown) => console.log(`${label}:`, JSON.stringify(value));
const tally = (xs: (string | number)[]) => xs.reduce<Record<string, number>>((a, x) => { a[x] = (a[x] ?? 0) + 1; return a; }, {});
const st = (r: { status: number; code: string | null; cookies: number }) => `${r.status}${r.code ? ` ${r.code}` : ''} 쿠키${r.cookies}`;
const alive = async (token: string) => (await call('auth.getCurrentUser', null, { token })).status;

const a = person('a');
const first = await call('auth.signup', a);
show('A 가입', st(first));
show('A 같은 키, 다른 비밀번호', st(await call('auth.signup', { ...a, password: 'other-pass-phrase' })));
show('A 다른 키', st(await call('auth.signup', { ...a, signupKey: id() })));
show('A 키 없음', st(await call('auth.signup', { ...a, signupKey: undefined })));
show('A 키 null', st(await call('auth.signup', { ...a, signupKey: null })));
const named = await call('auth.signup', { ...a, name: '다른 이름', email: ` ${a.email.toUpperCase()} ` });
show('A 같은 키, 다른 이름과 대문자 이메일', [st(named), named.user === first.user, named.name]);
const b = await call('auth.signup', { ...a, email: `b-${randomUUID().slice(0, 8)}@tooday.app` });
show('A의 키로 다른 이메일', [st(b), 'A와 다른 계정', b.user !== first.user]);

const out = await call('auth.logoutAll', undefined, { token: first.token });
const again = await call('auth.signup', a);
show('모든 기기 로그아웃 뒤 옛 키', [out.status, st(again), '옛 토큰', await alive(first.token), '새 토큰', await alive(again.token)]);
const changed = await call('auth.changePassword', { currentPassword: a.password, newPassword: 'second-pass-phrase' }, { token: again.token });
show('비밀번호 변경', changed.status);
show('변경 뒤 옛 비밀번호와 옛 키', st(await call('auth.signup', a)));
const withNew = await call('auth.signup', { ...a, password: 'second-pass-phrase' });
show('변경 뒤 새 비밀번호와 옛 키', [st(withNew), withNew.user === first.user]);
const gone = await call('auth.deleteAccount', { password: 'second-pass-phrase' }, { token: withNew.token });
const reborn = await call('auth.signup', a);
show('계정 삭제 뒤 옛 키', [gone.status, st(reborn), '새 계정', reborn.user !== first.user]);

const c = person('limit');
const same = nextIp();
const six: string[] = [];
for (let i = 0; i < 6; i += 1) six.push(st(await call('auth.signup', c, { ip: same })));
show('같은 IP에서 같은 가입 여섯 번', six);

const logOf = async () => (await Bun.file('/tmp/bff.log').text()).split('\n');
const d = person('guess');
await call('auth.signup', d);
const before = (await logOf()).length;
const guesses: string[] = [];
for (let i = 0; i < 150; i += 1) guesses.push(st(await call('auth.signup', { ...d, password: `wrong-guess-${i}` })));
await Bun.sleep(300);
const between = await logOf();
show('키를 아는 쪽이 IP 150개로 비밀번호를 틀림(가입)', tally(guesses));
show('그때의 보안 로그', tally(between.slice(before).filter((l) => /auth_|rate_limited/.test(l)).map((l) => /auth_[a-z_]+|rate_limited/.exec(l)?.[0] ?? '')));
const logins: string[] = [];
for (let i = 0; i < 150; i += 1) logins.push(st(await call('auth.login', { email: d.email, password: `wrong-guess-${i}` })));
await Bun.sleep(300);
show('같은 일을 로그인으로', tally(logins));
show('그때의 보안 로그', tally((await logOf()).slice(between.length).filter((l) => /auth_|rate_limited/.test(l)).map((l) => /auth_[a-z_]+|rate_limited/.exec(l)?.[0] ?? '')));

const e = person('time');
await call('auth.signup', e);
const median = async (make: () => Person) => {
  const xs: number[] = [];
  for (let i = 0; i < 60; i += 1) xs.push((await call('auth.signup', make())).ms);
  xs.sort((x, y) => x - y);
  return { p50: +xs[30].toFixed(2), p90: +xs[54].toFixed(2) };
};
show('시간 ms, 있는 이메일에 키 없음', await median(() => ({ ...e, signupKey: undefined })));
show('시간 ms, 있는 이메일에 틀린 키', await median(() => ({ ...e, signupKey: randomUUID() })));
show('시간 ms, 맞는 키에 틀린 비밀번호', await median(() => ({ ...e, password: 'nope-nope-nope' })));
show('시간 ms, 없는 이메일(새 계정)', await median(() => person('new')));

const race = { users: new Set<number>(), audits: new Set<number>(), ids: new Set<number>(), statuses: [] as string[] };
for (let i = 0; i < 60; i += 1) {
  const p = person('race');
  const rs = await Promise.all(Array.from({ length: 6 }, () => call('auth.signup', p)));
  race.statuses.push(...rs.map(st));
  race.ids.add(new Set(rs.filter((r) => r.user).map((r) => r.user)).size);
  race.users.add((await sql`select id from users where email = ${p.email}`).length);
  race.audits.add((await sql`select a.event from audit_events a join users u on u.id::text = a.user_id::text where u.email = ${p.email}`).length);
}
show('같은 키 6개가 겹침 × 60', { 답: tally(race.statuses), 계정수: [...race.users], 감사기록수: [...race.audits], 답한계정수: [...race.ids] });
const rival: string[] = [];
for (let i = 0; i < 60; i += 1) {
  const p = person('rival');
  const rs = await Promise.all([p, { ...p, signupKey: id() }, { ...p, password: 'rival-pass-phrase' }, { ...p, signupKey: undefined }].map((x) => call('auth.signup', x)));
  rival.push(`성공 ${rs.filter((r) => r.status === 200).length}, 나머지 ${rs.filter((r) => r.status !== 200).map((r) => r.code).join('/')}`);
}
show('같은 이메일을 키·비밀번호가 다른 넷이 겹침 × 60', tally(rival));

const swap: string[] = [];
for (let i = 0; i < 60; i += 1) {
  const p = person('swap');
  const s = await call('auth.signup', p);
  const resume = async (wait: number) => { await Bun.sleep(wait); return call('auth.signup', p); };
  const [change, ...rs] = await Promise.all([call('auth.changePassword', { currentPassword: p.password, newPassword: 'second-pass-phrase' }, { token: s.token }), resume(0), resume(i / 4), resume(i / 2), resume(i)]);
  const live = await Promise.all(rs.filter((r) => r.status === 200).map((r) => alive(r.token)));
  swap.push(`변경 ${change.status}, 이어 감 ${live.length}, 그 가운데 산 세션 ${live.filter((x) => x === 200).length}`);
}
show('비밀번호 변경과 이어 가기가 겹침 × 60', tally(swap));

const f = person('broken');
await call('auth.signup', f);
await sql`alter table users rename column signup_key to signup_key_x`;
show('이어 갈 수 있는지 읽다가 DB 오류', st(await call('auth.signup', f)));
show('새로 만들다가 DB 오류', st(await call('auth.signup', person('broken-new'))));
await sql`alter table users rename column signup_key_x to signup_key`;
show('고친 뒤 다시', st(await call('auth.signup', f)));
show('형식이 틀린 키의 답에 값이 되돌아오나', (await call('auth.signup', { ...f, signupKey: 'zz-malformed-zz' })).text.slice(0, 400));
await Bun.sleep(500);
const logs = (await Bun.file('/tmp/bff.log').text()) + (await Bun.file('/tmp/bff.err').text());
show('로그 크기와 키가 나온 수', [logs.length, seen.length, seen.filter((v) => logs.includes(v)).length, logs.includes('zz-malformed-zz'), logs.includes('first-pass-phrase')]);
const redis = new Bun.RedisClient('redis://127.0.0.1:6379');
const keys = (await redis.send('KEYS', ['*'])) as string[];
show('Redis 키 수와 가입 키가 든 수', [keys.length, keys.filter((k) => seen.some((v) => k.includes(v))).length]);
show('감사 기록의 열', (await sql`select column_name from information_schema.columns where table_name = 'audit_events'`).map((r: { column_name: string }) => r.column_name));
child.kill();
process.exit(0);
