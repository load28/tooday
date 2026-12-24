import { join } from 'node:path';
import { RedisClient } from 'bun';
import { waitFor } from './chrome.ts';
const redis = new RedisClient(process.env.REDIS_TEST_URL);
const bff = Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: join(import.meta.dir, '../apps/bff'), env: { PATH: process.env.PATH, DATABASE_URL: process.env.PG_TEST_URL!, REDIS_URL: process.env.REDIS_TEST_URL!, BFF_PORT: '3012', BFF_ALLOWED_ORIGINS: 'http://localhost:3000', BFF_RATE_LIMIT_SIGNUP_IP: '100000', BFF_SSE_MAX_CONNECTIONS_PER_USER: '50' }, stdout: 'ignore', stderr: 'ignore' });
await waitFor(async () => { if (!(await fetch('http://localhost:3012/ready')).ok) throw new Error('x'); });
const signup = async () => (await (await fetch('http://localhost:3012/trpc/auth.signup', { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native' }, body: JSON.stringify({ email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' }) })).json()).result.data;
await Promise.all((['자리가 보이자마자', '첫 글자를 받고', '보내고 1ms', '보내고 3ms', '보내고 6ms', '보내고 12ms'] as const).map(async (when) => {
  const { accessToken, user } = await signup(); const seats = () => redis.zcard(`sse:${user.id}`);
  const lines: string[] = []; let stuck = 0;
  for (let i = 0; i < 40; i++) {
    const stop = new AbortController(); const before = await seats();
    const res = fetch('http://localhost:3012/sync/events', { headers: { authorization: `Bearer ${accessToken}` }, signal: stop.signal }).catch(() => undefined);
    if (when === '자리가 보이자마자') { const t = Date.now(); while ((await seats()) === before && Date.now() - t < 1000); }
    else if (when === '첫 글자를 받고') { const r = await res; if (i === 0) lines.push(`상태 ${r?.status}`); await r?.body?.getReader().read(); }
    else await Bun.sleep(Number(/\d+/.exec(when)![0]));
    stop.abort(); await Bun.sleep(300); if ((await seats()) > before) stuck += 1;
  }
  lines.push(`40번 가운데 0.3초 뒤에도 남은 자리 ${stuck}`); await Bun.sleep(30_000); lines.push(`30초 뒤 ${await seats()}`); await Bun.sleep(30_000); lines.push(`60초 뒤 ${await seats()}`);
  console.log(`## [seat] ${when}: ${lines.join(', ')}`);
}));
bff.kill(); process.exit(0);
