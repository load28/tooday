const api = 'http://localhost:3002';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const day = (o: number) => new Date(Date.now() + o * 86400000).toISOString().slice(0, 10);
const call = (path: string, input: unknown, token: string, signal?: AbortSignal) => fetch(`${api}/trpc/${path}?input=${encodeURIComponent(JSON.stringify(input))}`, { headers: { authorization: `Bearer ${token}` }, signal }).then(async (r) => { await r.text(); return r.status; });
const signup = async () => {
  const answer = await fetch(`${api}/trpc/auth.signup`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native', origin: 'http://localhost:3000' }, body: JSON.stringify({ email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' }) });
  return (await answer.json()).result.data.accessToken as string;
};
const log = async () => (await Bun.file('/tmp/bff.log').text()).split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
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
process.exit(0);
