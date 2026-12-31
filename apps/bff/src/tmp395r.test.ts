import { test } from 'bun:test';
import { setup, SIGNUP_BODY, NATIVE_CLIENT_HEADERS } from '#bff/app.fixture';
const WEB = 'http://localhost:3000', SECOND = 'http://second.example';
const DROP = new Set(['x-request-id', 'date', 'set-cookie']);
const show = (r: Response) => `${r.status} ${[...r.headers].filter(([k]) => !DROP.has(k)).map(([k, v]) => `${k}=${v}`).sort().join(' ; ')}`;
test('행렬', async () => {
  const { app } = setup({ allowedOrigins: [WEB, SECOND] });
  const json = { 'Content-Type': 'application/json' };
  const made = await app.request('/trpc/auth.signup', { method: 'POST', headers: { ...json, ...NATIVE_CLIENT_HEADERS }, body: JSON.stringify(SIGNUP_BODY) });
  const { accessToken, refreshToken } = (await made.json() as any).result.data;
  const cookie = `tooday_access=${accessToken}`;
  let n = 0;
  for (const path of ['/trpc/task.update?account=a', '/trpc/auth.refresh', '/trpc/auth.login', '/trpc/task.changes', '/sync/events', '/health', '/none'])
    for (const origin of [WEB, SECOND, 'https://evil.example', 'http://localhost:3000.evil.example', 'http://LOCALHOST:3000', 'null', ''])
      for (const method of ['POST', 'GET', 'PUT', 'PURGE'])
        for (const ask of ['', 'content-type', 'content-type,authorization', 'content-type,x-client', '*']) {
          const headers: Record<string, string> = { 'Access-Control-Request-Method': method };
          if (origin) headers.Origin = origin;
          if (ask) headers['Access-Control-Request-Headers'] = ask;
          n += 1; console.log(`R|OPTIONS ${path} o=${origin} m=${method} h=${ask} :: ${show(await app.request(path, { method: 'OPTIONS', headers }))}`);
        }
  for (const origin of [WEB, SECOND, 'https://evil.example', 'null', ''])
    for (const auth of [{}, { Cookie: cookie }, { Authorization: `Bearer ${accessToken}` }, { Cookie: 'tooday_refresh=x' }] as Record<string, string>[]) {
      const h = { ...(origin ? { Origin: origin } : {}), ...auth };
      for (const type of ['application/json', 'text/plain'])
        for (const p of ['auth.refresh', 'task.update', 'auth.login', 'auth.nope'])
          { n += 1; console.log(`R|POST ${p} o=${origin} a=${Object.keys(auth)}${auth.Cookie?.slice(0, 14)} t=${type} :: ${show(await app.request(`/trpc/${p}`, { method: 'POST', headers: { ...h, 'Content-Type': type }, body: '{}' }))}`); }
      for (const p of ['/trpc/auth.getCurrentUser', '/sync/events', '/health', '/none'])
        { n += 1; const a = new AbortController(); const r = await app.request(p, { headers: h, signal: a.signal }); console.log(`R|GET ${p} o=${origin} a=${Object.keys(auth)}${auth.Cookie?.slice(0, 14)} :: ${show(r)}`); a.abort(); await r.body?.cancel().catch(() => {}); }
    }
  console.log(`N|${n} ${refreshToken.length > 0}`);
}, 60_000);
