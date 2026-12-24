import { it } from 'bun:test';
import { sql } from 'kysely';
import { createPostgresReadinessDatabase } from '#bff/platform/db/postgres';
import { ownerDatabase, pgTestUrl, testDatabase } from '#bff/platform/db/testing';
import { createReadiness } from '#bff/platform/readiness';
const logger = { info: (m: string, f: unknown) => console.log('## info', m, JSON.stringify(f)), warn: (m: string, f: unknown) => console.log('## warn', m, JSON.stringify(f)), error() {} };
async function probe(name: string, url: string, times = 3) {
  console.log('##', name);
  const db = createPostgresReadinessDatabase({ url, answerWithinMs: 2000, logger: logger as never });
  const r = createReadiness([{ name: 'database', required: true, run: async () => { await sql`select 1`.execute(db); } }], { logger: logger as never });
  for (let i = 0; i < times; i += 1) await r.check();
  await Promise.all([r.check(), r.check(), r.check()]);
  await db.destroy().catch(() => {});
}
it('msgs', async () => {
  await testDatabase(); const owner = await ownerDatabase();
  const at = (f: (u: URL) => void) => { const u = new URL(pgTestUrl); f(u); return u.toString(); };
  await probe('거절', at((u) => { u.port = '1'; }));
  await probe('없는 이름', at((u) => { u.hostname = 'nohost.invalid'; }));
  await sql`create role lim login password 'x' connection limit 0`.execute(owner);
  await probe('비밀번호', at((u) => { u.username = 'lim'; u.password = 'wrong'; }));
  await probe('한도', at((u) => { u.username = 'lim'; u.password = 'x'; }));
  await sql`drop role lim`.execute(owner);
  const silent = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
  await probe('답 없음', at((u) => { u.port = String(silent.port); }), 2);
  silent.stop(true);
}, 60_000);
