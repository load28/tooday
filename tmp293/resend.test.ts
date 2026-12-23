import { AsyncLocalStorage } from 'node:async_hooks';
import { execSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { retryIdempotent } from '@/app/idempotent-retry';
import { createTrpc } from '@/app/trpc';
import { createTaskServerCache } from '@/entities/task/server-cache';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));
const api = process.env.BFF_INTERNAL_URL ?? '';
const label = process.env.LABEL ?? '';
const say = (line: string) => appendFileSync('/tmp/resend.txt', `${line}\n`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const redis = () => execSync('docker ps -aq --filter publish=6379').toString().trim();
const pause = () => execSync(`docker pause ${redis()}`);
const unpause = () => execSync(`docker unpause ${redis()}`);
type Jar = Map<string, string>;
type Sent = { at: number; ms: number; name: string; status: number | string };
const current = new AsyncLocalStorage<Jar>();
const real = globalThis.fetch;
let sent: Sent[] = [];
let shared: Jar = new Map();
globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const jar = current.getStore() ?? shared;
  const name = new URL(String(input)).pathname.split('/').at(-1) ?? '';
  const headers = new Headers(init.headers);
  headers.set('origin', 'http://localhost:3000');
  if (jar.size) headers.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
  const started = performance.now();
  const record = (status: number | string) => sent.push({ at: started, ms: performance.now() - started, name, status });
  try {
    const res = await real(input, { ...init, headers });
    for (const line of res.headers.getSetCookie()) {
      const [pair = ''] = line.split(';');
      const at = pair.indexOf('=');
      if (/max-age=0/i.test(line)) jar.delete(pair.slice(0, at));
      else jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    record(res.status);
    return res;
  } catch (error) {
    record((error as Error).name);
    throw error;
  }
}) as typeof fetch;
const items = new Map<string, string>();
vi.stubGlobal('window', { localStorage: { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => items.set(k, v), removeItem: (k: string) => items.delete(k) }, __TOODAY_CONFIG__: { bffUrl: api } });
const { rpc } = createTrpc();
let n = 0;
async function signUp(jar: Jar) {
  await current.run(jar, async () => {
    await rpc.auth.signup.mutate({ email: `m${Date.now()}x${n++}@tooday.app`, name: '하나', password: `correct-horse-${Date.now()}`, signupKey: crypto.randomUUID() } as never);
  });
}
const expireAccess = (jar: Jar) => { for (const key of [...jar.keys()]) if (/access/.test(key)) jar.delete(key); };
const summary = (from: number) => {
  const names = new Map<string, string[]>();
  for (const s of sent) names.set(s.name, [...(names.get(s.name) ?? []), `${s.status}@${Math.round(s.at - from)}+${Math.round(s.ms)}`]);
  return `${sent.length}개 ${[...names].map(([k, v]) => `${k} ${v.length}(${v.join(' ')})`).join(', ')}`;
};
const draft = () => ({ id: crypto.randomUUID(), projectId: null, title: '회의', date: '2026-12-23', startAt: '09:00', durationMin: 30 });
const create = (input: ReturnType<typeof draft>) => retryIdempotent(() => rpc.task.create.mutate(input));
async function run(name: string, work: () => Promise<unknown>) {
  sent = [];
  const from = performance.now();
  const outcome = await work().then((v) => `성공 ${JSON.stringify(v).slice(0, 60)}`, (e) => `실패 ${e.data?.httpStatus ?? e.meta?.causes ?? e.message}`);
  say(`[${label}] ${name}: ${Math.round(performance.now() - from)}ms ${outcome} | ${summary(from)}`);
}

it('다시 보내는 수', async () => {
  await signUp(shared);
  const mine = (await rpc.task.create.mutate(draft())).task;
  const operations: [string, () => Promise<unknown>][] = [
    ['생성', () => create(draft())],
    ['프로젝트 생성', () => retryIdempotent(() => rpc.task.createProject.mutate({ id: crypto.randomUUID(), name: '앱', color: 'blue' }))],
    ['수정', () => rpc.task.update.mutate({ id: mine.id, patch: { title: '새 이름' } })],
    ['삭제', () => rpc.task.delete.mutate({ id: mine.id })],
    ['모두 로그아웃', () => rpc.auth.logoutAll.mutate()],
    ['사용자 확인', () => rpc.auth.getCurrentUser.query()],
    ['델타', () => rpc.task.changes.query({ cursor: 0 })],
  ];
  if (process.env.MODE === 'throttled') {
    const saved = new Map(shared);
    await rpc.auth.refresh.mutate({} as never).catch(() => {});
    for (const [name, work] of operations) { shared = new Map(saved); expireAccess(shared); await run(`갱신 한도: ${name}`, work); }
    return;
  }
  const saved = new Map(shared);
  pause();
  await sleep(300);
  for (const [name, work] of operations) await run(`Redis 멈춤, 액세스 유효: ${name}`, work);
  for (const [name, work] of operations) { shared = new Map(saved); expireAccess(shared); await run(`Redis 멈춤, 액세스 만료: ${name}`, work); }
  shared = new Map(saved);
  unpause();
  await sleep(6000);
  const input = draft();
  pause();
  setTimeout(unpause, 1500);
  await run('1.5초 멈춤에 걸친 생성', () => create(input));
  await sleep(6000);
  const rows = (await rpc.task.changes.query({ cursor: 0 })).tasks.filter(({ id }) => id === input.id).length;
  say(`[${label}] 그 id의 업무 ${rows}개`);
}, 480_000);

it.skipIf(process.env.MODE === 'throttled')('열린 화면이 스스로 다시 읽는 수', async () => {
  shared = new Map();
  await signUp(shared);
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  let signal = () => {};
  const cache = createTaskServerCache('u', {
    snapshot: (scope, s) => rpc.task.snapshot.query(scope, { signal: s }), changes: (request, s) => rpc.task.changes.query(request, { signal: s }),
    update: (i, s) => rpc.task.update.mutate(i, { signal: s }), create: (i, s) => rpc.task.create.mutate(i, { signal: s }), remove: (id, s) => rpc.task.delete.mutate({ id }, { signal: s }),
    createProject: (i, s) => rpc.task.createProject.mutate(i, { signal: s }), subscribe: (l) => { signal = l; return () => {}; }, summaries: (s) => rpc.task.projects.query(undefined, { signal: s }), insights: (i, s) => rpc.task.insights.query(i, { signal: s }),
  }, { realtime: true });
  await cache.preload({ kind: 'range', from: '2026-12-21', to: '2026-12-27' });
  await sleep(500);
  pause();
  await sleep(300);
  sent = [];
  const from = performance.now();
  signal();
  await sleep(40_000);
  say(`[${label}] 멈춘 40초 동안 델타: ${summary(from)}`);
  unpause();
  sent = [];
  const back = performance.now();
  await sleep(20_000);
  say(`[${label}] 돌아온 뒤 20초: ${summary(back)}`);
  vi.restoreAllMocks();
  await cache.dispose();
}, 120_000);

it.skipIf(process.env.MODE === 'throttled')('100명이 멈춘 동안 함께 생성', async () => {
  const people = Array.from({ length: 100 }, () => new Map() as Jar);
  for (let i = 0; i < people.length; i += 10) await Promise.all(people.slice(i, i + 10).map(signUp));
  await sleep(1000);
  for (const stop of [1500, 3000, 60_000]) {
    pause();
    const timer = setTimeout(unpause, stop);
    await sleep(50);
    sent = [];
    const from = performance.now();
    const results = await Promise.allSettled(people.map((jar) => current.run(jar, () => create(draft()))));
    const ok = results.filter(({ status }) => status === 'fulfilled').length;
    const by = (list: Sent[]) => Object.entries(Object.groupBy(list, ({ name, status }) => `${name} ${status}`)).map(([k, v]) => `${k}: ${v?.length}`).join(', ');
    const perSecond = Object.entries(Object.groupBy(sent, ({ at }) => Math.floor((at - from) / 500) * 0.5)).map(([k, v]) => `${k}초 ${v?.length}`).join(', ');
    say(`[${label}] 100명 생성, ${stop}ms 멈춤: 성공 ${ok}, ${Math.round(performance.now() - from)}ms, 요청 ${sent.length} (${by(sent)}) | 0.5초마다 ${perSecond} | 가장 긴 응답 ${Math.round(Math.max(...sent.map(({ ms }) => ms)))}ms`);
    if (stop === 60_000) { clearTimeout(timer); unpause(); }
    await sleep(10_000);
  }
  expect(true).toBe(true);
}, 480_000);
