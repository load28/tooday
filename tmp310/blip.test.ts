import { AsyncLocalStorage } from 'node:async_hooks';
import { execSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { retryIdempotent } from '@/app/idempotent-retry';
import { createTrpc } from '@/app/trpc';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));
const api = process.env.BFF_INTERNAL_URL ?? '';
const label = process.env.LABEL ?? '';
const say = (line: string) => appendFileSync('/tmp/blip.txt', `${line}\n`);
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



const stopSeconds = process.env.STOPS?.split(',').map(Number) ?? [];
it.skipIf(process.env.PART !== 'short')('짧은 멈춤에 걸친 한 번', async () => {
  shared = new Map(); await signUp(shared);
  const mine = (await rpc.task.create.mutate(draft())).task;
  let version = mine.version;
  for (const stop of stopSeconds) {
    for (const [name, work] of [
      ['수정', () => rpc.task.update.mutate({ id: mine.id, patch: { title: `이름 ${crypto.randomUUID()}` } })],
      ['사용자 확인', () => rpc.auth.getCurrentUser.query()],
      ['프로젝트 목록', () => rpc.task.projects.query()],
    ] as [string, () => Promise<unknown>][]) {
      pause(); setTimeout(unpause, stop);
      await run(`${stop}ms 멈춤, ${name}`, work);
      await sleep(6000);
    }
    const now = (await rpc.task.changes.query({ cursor: 0 })).tasks.find(({ id }) => id === mine.id)?.version ?? 0;
    say(`[${label}] ${stop}ms 멈춤, 수정이 저장된 횟수 ${now - version}`); version = now;
    const input = draft();
    pause(); setTimeout(unpause, stop);
    await run(`${stop}ms 멈춤, 생성`, () => create(input)); await sleep(6000);
    say(`[${label}] ${stop}ms 멈춤, 그 id의 업무 ${(await rpc.task.changes.query({ cursor: 0 })).tasks.filter(({ id }) => id === input.id).length}개`);
    const kept = new Map(shared); shared = new Map(); await signUp(shared);
    pause(); setTimeout(unpause, stop);
    await run(`${stop}ms 멈춤, 모두 로그아웃`, () => rpc.auth.logoutAll.mutate()); await sleep(6000);
    shared = kept;
  }
}, 400_000);

it.skipIf(process.env.PART !== 'long')('계속 멈춤', async () => {
  shared = new Map(); await signUp(shared);
  const saved = new Map(shared);
  pause(); await sleep(300);
  await run('계속 멈춤, 사용자 확인', () => rpc.auth.getCurrentUser.query());
  await run('계속 멈춤, 모두 로그아웃', () => rpc.auth.logoutAll.mutate());
  await run('계속 멈춤, 로그아웃', () => rpc.auth.logout.mutate({}));
  await run('계속 멈춤, 생성', () => create(draft()));
  await run('계속 멈춤, 공개 조회', () => rpc.pub.appConfig.query());
  await sleep(12_000);
  await run('끊긴 뒤 계속 멈춤, 사용자 확인', () => rpc.auth.getCurrentUser.query());
  await run('끊긴 뒤 계속 멈춤, 생성', () => create(draft()));
  await run('끊긴 뒤 계속 멈춤, 로그아웃', () => rpc.auth.logout.mutate({}));
  shared = new Map(saved); expireAccess(shared);
  await run('계속 멈춤, 액세스 만료, 사용자 확인', () => rpc.auth.getCurrentUser.query());
  unpause(); await sleep(7000);
  for (const stop of [1500, 2500]) {
    shared = new Map(); await signUp(shared); expireAccess(shared);
    pause(); setTimeout(unpause, stop);
    await run(`${stop}ms 멈춤, 액세스 만료, 사용자 확인`, () => rpc.auth.getCurrentUser.query()); await sleep(7000);
  }
}, 240_000);

it.skipIf(process.env.PART !== 'long')('한 IP에서 함께 생성', async () => {
  const people = Array.from({ length: 100 }, () => new Map() as Jar);
  for (let i = 0; i < people.length; i += 10) await Promise.all(people.slice(i, i + 10).map(signUp));
  await sleep(1000);
  for (const stop of [3000, 25_000]) {
    pause(); const timer = setTimeout(unpause, stop); await sleep(50); sent = [];
    const from = performance.now();
    const results = await Promise.allSettled(people.map((jar) => current.run(jar, () => create(draft()))));
    const by = Object.entries(Object.groupBy(sent, ({ name, status }) => `${name} ${status}`)).map(([k, v]) => `${k}: ${v?.length}`).join(', ');
    say(`[${label}] 100명 생성, ${stop}ms 멈춤: 성공 ${results.filter(({ status }) => status === 'fulfilled').length}, ${Math.round(performance.now() - from)}ms, 요청 ${sent.length} (${by})`);
    if (stop === 25_000) { clearTimeout(timer); unpause(); }
    await sleep(8000);
  }
  expect(true).toBe(true);
}, 240_000);
