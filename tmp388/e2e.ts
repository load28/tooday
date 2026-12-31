import { RedisClient, SQL } from 'bun';
const PG = process.env.PG_TEST_URL!, REDIS = process.env.REDIS_TEST_URL!, admin = new RedisClient(REDIS), sql = new SQL(PG);
const start = async (dir: string, port: number) => { const p = Bun.spawn(['bun', '--no-env-file', 'src/index.ts'], { cwd: dir, env: { PATH: process.env.PATH!, DATABASE_URL: PG, REDIS_URL: REDIS, BFF_ALLOWED_ORIGINS: 'http://localhost:4100', BFF_RATE_LIMIT_SIGNUP_IP: '1000', BFF_PORT: String(port) }, stdout: 'ignore', stderr: 'inherit' }); for (let i = 0; i < 100; i++) { if (await fetch(`http://localhost:${port}/ready`).then((r) => r.ok, () => false)) return p; await Bun.sleep(200); } throw new Error('not ready'); };
const user = async (port: number) => { const email = `${crypto.randomUUID()}@tooday.app`; const r = await fetch(`http://localhost:${port}/trpc/auth.signup`, { method: 'POST', headers: { 'content-type': 'application/json', 'X-Client': 'native' }, body: JSON.stringify({ email, password: crypto.randomUUID(), name: 'a' }) }); const { result: { data } } = (await r.json()) as any; const [{ id }] = await sql`select id from users where email = ${email}`; return { id: id as string, token: data.accessToken as string }; };
const tab = (port: () => number, u: { token: string }, cid = crypto.randomUUID() as string, again = true) => { const t = { live: false, closes: 0, refused: 0 }; void (async () => { for (;;) { const r = await fetch(`http://localhost:${port()}/sync/events?connection=${cid}`, { headers: { Authorization: `Bearer ${u.token}` } }).catch(() => null); let text = ''; if (r?.body) for await (const c of r.body) { text += new TextDecoder().decode(c); if (text.includes('event: change')) t.live = true; } if (t.live) t.closes++; else t.refused++; t.live = false; if (!again) return; await Bun.sleep(Number([...text.matchAll(/retry: (\d+)/g)].at(-1)?.[1] ?? 3000)); } })(); return t; };
async function run(V: string, dir: string, port: number) {
  await start(dir, port); await start(dir, port + 1); let n = 0; const either = () => port + (n++ % 2);
  const [a, b, c, d] = [await user(port), await user(port), await user(port), await user(port)];
  const open = (u: any, k: number) => Array.from({ length: k }, () => { const p = either(); return tab(() => p, u); });
  const show = async (name: string, u: any, tabs: any[]) => console.log(`E2E| ${V} | ${name} | 열린 연결 ${tabs.filter((t) => t.live).length}, 센 자리 ${await admin.send('ZCOUNT', [`sse:${u.id}`, String(Date.now()), '+inf'])}, 닫힘 [${tabs.map((t) => t.closes)}], 거절 ${tabs.reduce((s, t) => s + t.refused, 0)}`);
  const A = open(a, 5), B = open(b, 5), D = open(d, 5); await Bun.sleep(2000); await show('연 직후', a, A);
  await admin.send('DEL', [`sse:${a.id}`]); await admin.send('DEL', [`sse:${b.id}`]); B.push(...open(b, 5));
  await Bun.sleep(1500); await show('자리를 잃은 직후', a, A); await Bun.sleep(27_000); await show('자리를 잃고 28초 뒤', a, A); await show('그사이 다섯을 더 열고 28초 뒤', b, B);
  const cid = crypto.randomUUID(); const before = tab(() => port, c, cid, false); await Bun.sleep(1000);
  return { async slow() { const after = tab(() => port + 1, c, cid, false); await Bun.sleep(1000); await show('자리를 잡는 답이 늦은 직후(앞, 뒤)', c, [before, after]); await Bun.sleep(74_000); await show('75초 뒤(앞, 뒤)', c, [before, after]); await show('내내 그대로 둔 다섯', d, D); } };
}
const both = await Promise.all([run('main', 'apps/bffmain', 4102), run('T388', 'apps/bff', 4112)]);
await admin.send('CLIENT', ['PAUSE', '800', 'WRITE']); await Promise.all(both.map((r) => r.slow())); process.exit(0);
