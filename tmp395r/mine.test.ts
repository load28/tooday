import { test } from 'bun:test';
import { api, call, gate, sql, V, web, w, waitFor, world } from './base.ts';
const say = (n: string, r: unknown) => console.log(`M|${V} ${n}: ${r}`);
const tally = () => { const m: Record<string, number> = {}; for (const s of gate.seen) { const k = `${s.method} ${s.path.split('?')[0]} ${s.status}`; m[k] = (m[k] ?? 0) + 1; } return JSON.stringify(m); };
test('리뷰', async () => {
  const { id, ids: [task] } = await world(2);
  gate.delay = 150;
  await Bun.sleep(1500); gate.seen.length = 0;
  const took: number[] = [];
  for (let i = 0; i < 6; i += 1) {
    await Bun.sleep(7_000);
    await w.page.evaluate('performance.clearResourceTimings()');
    await w.page.evaluate(`document.querySelector('button[aria-pressed]').click()`);
    took.push(await waitFor(async () => { const d = await w.page.evaluate(`performance.getEntriesByType('resource').filter(({ name }) => name.includes('/trpc/task.update')).at(-1)?.duration`); if (!d) throw new Error('x'); return d; }));
  }
  say('150ms, 7초 간격 여섯 번', `${took.map(Math.round).join('/')} ${tally()}`);
  gate.delay = 0;
  for (const p of ['auth.refresh', 'auth.refresh']) { say(p, await call(p, { refreshKey: crypto.randomUUID() })); await Bun.sleep(6_000); }
  gate.seen.length = 0;
  await w.page.open(`${web}/today`); await Bun.sleep(2500);
  say('화면을 새로 연 뒤(SSE 포함)', tally());
  const path = `task.update?account=${id.slice(-8)}`;
  say('기억', await call(path, { id: task, patch: { title: 'ok' } }));
  say('Authorization을 더함', await call(path, { id: task, patch: { title: 'ok2' } }, { headers: { authorization: 'Bearer x' } }));
  say('text/plain', await call(path, { id: task, patch: { title: 'no' } }, { headers: { 'content-type': 'text/plain' } }));
  say('로그인에 X-Client(기억 뒤)', `${await call('auth.login', { email: 'x@y.zz', password: 'p' })} / ${await call('auth.login', { email: 'x@y.zz', password: 'p' }, { headers: { 'x-client': 'native' } })}`);
  gate.port = 4105;
  say('출처를 뺀 BFF: 저장', await call(path, { id: task, patch: { title: 'evil' } }));
  say('출처를 뺀 BFF: refresh', await call('auth.refresh', { refreshKey: crypto.randomUUID() }));
  say('출처를 뺀 BFF: 처음 묻는 logout', await call('auth.logout', {}));
  say('제목', (await sql`select title from tasks where id = ${task}`)[0].title);
}, 150_000);
