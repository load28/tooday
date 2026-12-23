import pg from 'pg';
const B = 'http://localhost:3999';
const [mode, ...rest] = process.argv.slice(2);
const q = (p: string, input: unknown) => `${B}/trpc/${p}?input=${encodeURIComponent(JSON.stringify(input))}`;
async function call(token: string, p: string, input: unknown) {
  const t = performance.now();
  try {
    const r = await fetch(q(p, input), { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    await r.arrayBuffer();
    return { s: String(r.status), ms: performance.now() - t };
  } catch (e) { return { s: (e as Error).name, ms: performance.now() - t }; }
}
const tally = (rs: { s: string }[]) => JSON.stringify(rs.reduce<Record<string, number>>((a, r) => ({ ...a, [r.s]: (a[r.s] ?? 0) + 1 }), {}));
const pct = (xs: number[], p: number) => Math.round([...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))] ?? 0);
const OPS: Record<string, [string, unknown]> = {
  insights: ['task.insights', { today: '2026-12-23', days: 28 }],
  range: ['task.range', { from: '2026-11-01', to: '2026-12-31' }],
  projects: ['task.projects', undefined],
  byId: ['task.byId', { id: crypto.randomUUID() }],
};
if (mode === 'setup') {
  const users = await Promise.all(['a', 'b', 'c', 'd', 'e', 'f'].map(async (n) => {
    const r = await fetch(`${B}/trpc/auth.signup`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native', origin: 'http://localhost:3000' }, body: JSON.stringify({ email: `${n}@example.com`, password: 'long-walk-3-hills', name: n }) });
    const j = await r.json() as any;
    if (!r.ok) throw new Error(JSON.stringify(j));
    return { id: j.result.data.user.id as string, token: j.result.data.accessToken as string };
  }));
  const c = new pg.Client({ connectionString: process.env.PG_TEST_URL }); await c.connect();
  for (const u of users) {
    const n = u === users.at(-1) ? 50 : Number(rest[0]);
    await c.query(`insert into tasks (id,user_id,title,date,start_at,duration_min,status,position,sync_seq) select gen_random_uuid(),$1,'회의 준비와 자료 정리',(date '2026-11-01' + (g % 60))::text,'09:00',30,case when g%3=0 then 'done' else 'todo' end,'b'||lpad(g::text,6,'0'),g from generate_series(1,$2::int) g`, [u.id, n]);
  }
  await c.query('analyze'); await c.end();
  await Bun.write('/tmp/users.json', JSON.stringify(users));
} else {
  const users = await Bun.file('/tmp/users.json').json() as { id: string; token: string }[];
  if (mode === 'crowd') {
    const [ui, op, n] = rest; const [p, input] = OPS[op as string]!;
    const t = performance.now();
    const rs = await Promise.all(Array.from({ length: Number(n) }, () => call(users[Number(ui)]!.token, p, input)));
    console.log(`  crowd ${op}x${n} total=${Math.round(performance.now() - t)}ms ${tally(rs)} p50=${pct(rs.map((r) => r.ms), 0.5)} max=${pct(rs.map((r) => r.ms), 1)}`);
  } else if (mode === 'other') {
    const token = users.at(-1)!.token; const until = performance.now() + Number(rest[0]); const rs: { s: string; ms: number }[] = [];
    while (performance.now() < until) { rs.push(await call(token, 'task.range', { from: '2026-12-01', to: '2026-12-31' })); await Bun.sleep(50); }
    console.log(`  other n=${rs.length} ${tally(rs)} p50=${pct(rs.map((r) => r.ms), 0.5)} p95=${pct(rs.map((r) => r.ms), 0.95)} max=${pct(rs.map((r) => r.ms), 1)}`);
  }
}
