const api = `http://localhost:${process.env.P}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const day = (o: number) => new Date(Date.now() + o * 86400000).toISOString().slice(0, 10);
const call = (path: string, input: unknown, token: string, signal?: AbortSignal) => fetch(`${api}/trpc/${path}?input=${encodeURIComponent(JSON.stringify(input))}`, { headers: { authorization: `Bearer ${token}` }, signal }).then(async (r) => { await r.text(); return r.status; });
const ids = new Map<string, string>();
const signup = async () => {
  const answer = await fetch(`${api}/trpc/auth.signup`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native', origin: 'http://localhost:3000' }, body: JSON.stringify({ email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' }) });
  const { accessToken, user } = (await answer.json()).result.data;
  ids.set(accessToken, user.id);
  return accessToken as string;
};
const log = async () => (await Bun.file(`/tmp/bff${process.env.P}.log`).text()).split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
const count = (xs: unknown[]) => JSON.stringify(xs.reduce<Record<string, number>>((m, x) => { m[String(x)] = (m[String(x)] ?? 0) + 1; return m; }, {}));
async function scenario(name: string, act: (token: string) => Promise<void>, after: { path: string; input: unknown }) {
  const token = await signup();
  await sleep(300);
  const before = (await log()).length;
  await act(token);
  const from = performance.now();
  const status = await call(after.path, after.input, token).catch(String);
  const took = performance.now() - from;
  await sleep(12_000);
  const lines = (await log()).slice(before);
  const reads = lines.filter((l) => l.message === 'request' && String(l.path).startsWith('/trpc/task.'));
  console.log(`${process.env.SLOW}ms | ${name}: 다음 화면 ${status} ${(took / 1000).toFixed(2)}초 | 실제로 읽기 시작한 수 ${lines.filter((l) => l.message === 'tmp_read').length} | 요청 로그 ${count(reads.map((l) => l.status))} | 오류 로그 ${lines.filter((l) => l.level === 'error').length}`);
}
const drop = (token: string, path: string, input: unknown, ms: number) => { const c = new AbortController(); void call(path, input, token, c.signal).catch(() => {}); return sleep(ms).then(() => c.abort()); };
const WEEK = { kind: 'range', from: day(0), to: day(6) };
await scenario('끊은 것 없음', async () => {}, { path: 'task.snapshot', input: WEEK });
await scenario('인사이트 기간을 0.3초마다 10번 바꿈', async (t) => { for (let i = 0; i < 10; i++) await drop(t, 'task.insights', { today: day(0), days: i % 2 ? 7 : 28 }, 300); }, { path: 'task.snapshot', input: WEEK });
await scenario('화면 셋이 읽는 것을 0.5초마다 5번 새로 고침', async (t) => { for (let i = 0; i < 5; i++) await Promise.all([drop(t, 'task.snapshot', WEEK, 500), drop(t, 'task.projects', null, 500), drop(t, 'task.insights', { today: day(0), days: 7 }, 500)]); }, { path: 'task.snapshot', input: WEEK });
await scenario('인사이트 40개를 한꺼번에 보내고 0.1초 뒤 끊음', async (t) => { await Promise.all(Array.from({ length: 40 }, () => drop(t, 'task.insights', { today: day(0), days: 7 }, 100))); }, { path: 'task.snapshot', input: WEEK });
const db = new Bun.SQL(process.env.PG_TEST_URL!);
{
  const token = await signup();
  const id = ids.get(token)!;
  const before = (await log()).length;
  const c = new AbortController();
  await db.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${id}))`;
    const sent = Array.from({ length: 10 }, (_, i) => fetch(`${api}/trpc/task.create`, { method: 'POST', signal: c.signal, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ title: `쓰기 ${i}`, projectId: null, date: day(0), startAt: '09:00', durationMin: 30 }) }).then((r) => r.status, (e) => e.name));
    await sleep(500);
    c.abort();
    console.log('쓰기 10개를 보내고 0.5초 뒤 끊음: 보낸 쪽이 본 것', count(await Promise.all(sent)));
    await sleep(500);
  });
  await sleep(1500);
  const [row] = await db`select count(*)::int as n from tasks where user_id = ${id}`;
  const lines = (await log()).slice(before);
  console.log(`쓰기: 저장된 업무 ${row.n} | 요청 로그 ${count(lines.filter((l) => l.message === 'request' && l.path === '/trpc/task.create').map((l) => l.status))} | 오류 로그 ${lines.filter((l) => l.level === 'error').length}`);
}
{
  const token = await signup();
  const before = (await log()).length;
  const input = encodeURIComponent(JSON.stringify({ 0: { today: day(0), days: 7 }, 1: { today: day(0), days: 7 }, 2: { today: day(0), days: 28 }, 3: WEEK }));
  const c = new AbortController();
  void fetch(`${api}/trpc/task.insights,task.insights,task.insights,task.snapshot?batch=1&input=${input}`, { headers: { authorization: `Bearer ${token}` }, signal: c.signal }).catch(() => {});
  await sleep(100);
  c.abort();
  const from = performance.now();
  const status = await call('task.snapshot', WEEK, token);
  const took = performance.now() - from;
  await sleep(5000);
  const lines = (await log()).slice(before);
  console.log(`${process.env.SLOW}ms | 넷을 묶은 배치를 0.1초 뒤 끊음: 다음 화면 ${status} ${(took / 1000).toFixed(2)}초 | 읽기 시작 ${lines.filter((l) => l.message === 'tmp_read').length} | 요청 로그 ${count(lines.filter((l) => l.message === 'request' && String(l.path).startsWith('/trpc/task.')).map((l) => l.status))} | 오류 로그 ${lines.filter((l) => l.level === 'error').length}`);
}
process.exit(0);
