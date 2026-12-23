import { ACCOUNT_PARAM, accountTag, CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, SYNC_EVENTS_PATH, TRPC_ENDPOINT } from '@tooday/shared';
import { sign } from 'hono/jwt';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { testConfig } from '#bff/platform/config/testing';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';
import { recordingLogger } from '#bff/platform/testing';
import { memoryStores, testApp } from '#bff/testing';
import { createAppRouter } from '#bff/trpc/router';

const PW = 'tooday-pass-123';
const PROCS = createAppRouter({} as never)._def.procedures as unknown as Record<string, { _def: { type: string } }>;
const day = '2026-12-23';

async function world(state: string, client: 'native' | 'browser') {
  const config = testConfig();
  const stores = memoryStores(config);
  const { lines, logger } = recordingLogger();
  const mem = new MemoryRateLimiter();
  const hits: string[] = [];
  const limiter = { hit: (k: string, l: number, w: number) => { hits.push(k); return mem.hit(k, l, w); } };
  const app = testApp({ config, ...stores, logger, rateLimiters: { memory: limiter, open: limiter } as never });
  const nat = { 'Content-Type': 'application/json', [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND };
  const raw = async (p: string, input: object, h: Record<string, string> = {}) =>
    (await (await app.request(`${TRPC_ENDPOINT}/${p}`, { method: 'POST', headers: { ...nat, ...h }, body: JSON.stringify(input) })).json()).result?.data;
  const me = await raw('auth.signup', { email: 'me@tooday.app', password: PW, name: 'me' });
  const other = await raw('auth.signup', { email: 'other@tooday.app', password: PW, name: 'other' });
  const auth = { Authorization: `Bearer ${me.accessToken}` };
  const project = await raw('task.createProject', { name: 'p', color: 'blue' }, auth) ?? {};
  const task = await raw('task.create', { title: 't', projectId: null, date: day, startAt: '09:00', durationMin: 30 }, auth);
  let access: string | undefined = me.accessToken;
  let refresh: string | undefined = me.refreshToken;
  let account: string | undefined;
  const claims = { sub: me.user.id, sid: JSON.parse(atob(me.accessToken.split('.')[1])).sid, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 60 };
  const b64 = (o: object) => btoa(JSON.stringify(o)).replaceAll('=', '').replaceAll('+', '-').replaceAll('/', '_');
  const live = stores.refreshTokens.isSessionLive.bind(stores.refreshTokens);
  if (state === '없음') { access = undefined; refresh = undefined; }
  if (state === '갱신쿠키만') access = undefined;
  if (state === '맞는계정') account = accountTag(me.user.id);
  if (state === '다른계정') account = accountTag(other.user.id);
  if (state === '폐기') await stores.refreshTokens.revoke(me.refreshToken);
  if (state === '폐기+다른계정') { await stores.refreshTokens.revoke(me.refreshToken); account = accountTag(other.user.id); }
  if (state === '무효화시각') await stores.users.setSessionsValidAfter({ userId: me.user.id, validAfterSeconds: Math.floor(Date.now() / 1000) + 100, event: 'auth_logout_all', requestId: null } as never);
  if (state === '만료') access = await createAccessTokenService({ secret: config.jwtSecret, previousSecret: null, ttlMs: -60_000 }).sign({ userId: me.user.id, sessionId: claims.sid });
  if (state === '서명틀림') access = await sign(claims, 'another-signing-value', 'HS256');
  if (state === '서명없음') access = `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.`;
  if (state === '남의sub') { const [h, , s] = me.accessToken.split('.'); access = `${h}.${b64({ ...claims, sub: other.user.id })}.${s}`; }
  if (state === '쓰레기') access = 'x.y.z';
  if (state === '확인못함') stores.refreshTokens.isSessionLive = () => Promise.reject(new Error('down'));
  if (state === '확인못함+다른계정') { stores.refreshTokens.isSessionLive = () => Promise.reject(new Error('down')); account = accountTag(other.user.id); }
  void live;
  hits.length = 0;
  lines.length = 0;
  const touched: string[] = [];
  for (const name of ['tasks', 'projects', 'taskSync', 'users', 'refreshTokens'] as const) {
    const target = stores[name] as unknown as Record<string, unknown>;
    for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(target))) {
      if (key === 'constructor' || typeof target[key] !== 'function') continue;
      const original = target[key] as (...a: unknown[]) => unknown;
      const own = original.bind(target);
      if (key === 'isSessionLive' || key === 'getSessionCutoff') continue;
      if (name === 'tasks' || name === 'projects' || name === 'taskSync') target[key] = (...a: unknown[]) => { touched.push(`${name}.${key}`); return own(...a); };
    }
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (client === 'native') { headers[CLIENT_KIND_HEADER] = NATIVE_CLIENT_KIND; if (access) headers.Authorization = `Bearer ${access}`; }
  else { headers.Origin = 'http://localhost:3000'; headers.Cookie = [access && `${config.accessCookieName}=${access}`, refresh && `${config.refreshCookieName}=${refresh}`].filter(Boolean).join('; '); if (!headers.Cookie) delete headers.Cookie; }
  const inputs: Record<string, object | undefined> = {
    'auth.signup': { email: 'new@tooday.app', password: PW, name: 'n' }, 'auth.login': { email: 'me@tooday.app', password: PW },
    'auth.refresh': client === 'native' ? { refreshToken: refresh } : {}, 'auth.logout': client === 'native' ? { refreshToken: refresh } : {},
    'auth.changePassword': { currentPassword: PW, newPassword: 'tooday-pass-456' }, 'auth.deleteAccount': { password: PW }, 'auth.logoutAll': undefined, 'auth.getCurrentUser': undefined,
    'pub.appConfig': undefined, 'task.projects': undefined, 'task.snapshot': { kind: 'projects' }, 'task.range': { from: day, to: day },
    'task.byId': { id: task.task.id }, 'task.delete': { id: task.task.id }, 'task.update': { id: task.task.id, patch: { title: 'u' } },
    'task.create': { title: 'n', projectId: null, date: day, startAt: '10:00', durationMin: 30 }, 'task.changes': { cursor: 0 },
    'task.createProject': { name: 'q', color: 'blue' }, 'task.insights': { today: day, days: 7 }, 'task.project': { projectId: project.id ?? crypto.randomUUID() },
  };
  const q = account ? `${ACCOUNT_PARAM}=${account}` : '';
  const names = (s: string) => s.replaceAll(me.user.id, 'ME').replaceAll(other.user.id, 'OTHER');
  const send = async (list: string[]) => {
    const batch = list.length > 1;
    const type = PROCS[list[0] as string]?._def.type;
    const input = batch ? Object.fromEntries(list.map((p, i) => [i, inputs[p]]).filter(([, x]) => x !== undefined)) : inputs[list[0] as string];
    const params = [batch ? 'batch=1' : '', q, type === 'query' && input ? `input=${encodeURIComponent(JSON.stringify(input))}` : ''].filter(Boolean).join('&');
    const res = await app.request(`${TRPC_ENDPOINT}/${list.join(',')}${params ? `?${params}` : ''}`, type === 'query' ? { headers } : { method: 'POST', headers, body: JSON.stringify(input ?? {}) });
    const body = await res.json();
    const one = (b: { error?: { data?: { code?: string; appCode?: string } } }) => (b.error ? `${b.error.data?.code}/${b.error.data?.appCode ?? '-'}` : 'ok');
    const cookies = res.headers.getSetCookie().map((c) => (/Max-Age=0/i.test(c) ? '지움' : '줌'));
    return `${res.status} ${batch ? (body as []).map(one).join('+') : one(body)} 쿠키[${cookies}] 캐시[${res.headers.get('cache-control')}] 다시[${res.headers.get('retry-after') ?? ''}] 만진것[${touched.sort()}] 한도[${names(hits.join(','))}] 로그[${lines.filter((l) => l.message !== 'request').map((l) => `${l.message}:${names(String((l.fields as { userId?: string } | undefined)?.userId ?? ''))}`)}] 살아있음[${state.startsWith('확인못함') ? '-' : await live(claims.sid)}]`;
  };
  const sse = async () => {
    const c = new AbortController();
    const res = await app.request(`${SYNC_EVENTS_PATH}${q ? `?${q}` : ''}`, { headers, signal: c.signal });
    c.abort();
    return `${res.status}`;
  };
  return { send, sse };
}
const STATES = ['없음', '갱신쿠키만', '살아있음', '맞는계정', '다른계정', '폐기', '폐기+다른계정', '무효화시각', '만료', '서명틀림', '서명없음', '남의sub', '쓰레기', '확인못함', '확인못함+다른계정'];
const BATCH = [['pub.appConfig', 'task.projects', 'auth.getCurrentUser'], ['task.projects', 'pub.appConfig'], ['auth.logout', 'task.create'], ['task.create', 'auth.logout'], ['auth.logout', 'auth.logoutAll'], ['auth.refresh', 'task.create'], ['auth.login', 'task.create'], ['auth.changePassword', 'task.create']];
for (const client of ['native', 'browser'] as const)
  for (const state of STATES) {
    for (const list of [...Object.keys(PROCS).sort().map((p) => [p]), ...BATCH]) console.log(`${client} | ${state} | ${list.join(',')} | ${await (await world(state, client)).send(list)}`);
    console.log(`${client} | ${state} | SSE | ${await (await world(state, client)).sse()}`);
  }
process.exit(0);
