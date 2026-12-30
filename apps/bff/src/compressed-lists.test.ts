import { expect, it } from 'bun:test';
import { setup, signup, trpcPath } from '#bff/app.fixture';
import { authHeader, createProject, createTask, TASK_INPUT } from '#bff/task.fixture';
import type { CompressedList } from '#bff/trpc/compressed-lists';

const RANGE = { from: '2026-07-02', to: '2026-07-08' };

async function signedInApp() {
  const { app } = setup();
  const { token } = await signup(app);
  const { id: projectId } = await createProject(app, token);
  await createTask(app, token, { ...TASK_INPUT, projectId });
  const read = (path: string, acceptEncoding: string) =>
    app.request(path, {
      headers: { ...authHeader(token), Origin: 'http://localhost:3000', 'Accept-Encoding': acceptEncoding },
    });
  return { read, projectId };
}

const pathOf = (procedure: string, input: unknown) => `${trpcPath(procedure)}?input=${encodeURIComponent(JSON.stringify(input))}`;

const DAY = '2031-03-07';
const ID = '01980000-0000-7000-8000-0000000abcde';
const CURSOR = 7_654_321;

interface ListCase {
  input(projectId: string): unknown;
  notEchoed: { input: unknown; sent: string; status: number }[];
}

const LISTS = {
  snapshot: {
    input: () => ({ kind: 'range', ...RANGE }),
    notEchoed: [
      { input: { kind: 'range', from: DAY, to: DAY }, sent: DAY, status: 200 },
      { input: { kind: 'task', id: ID }, sent: ID, status: 200 },
      { input: { kind: 'project', projectId: ID }, sent: ID, status: 200 },
    ],
  },
  range: { input: () => RANGE, notEchoed: [{ input: { from: DAY, to: DAY }, sent: DAY, status: 200 }] },
  changes: { input: () => ({ cursor: 0 }), notEchoed: [{ input: { cursor: CURSOR }, sent: String(CURSOR), status: 200 }] },
  project: { input: (projectId) => ({ projectId }), notEchoed: [{ input: { projectId: ID }, sent: ID, status: 404 }] },
  projects: { input: () => undefined, notEchoed: [] },
} satisfies Record<CompressedList, ListCase>;

const LIST_CASES = Object.entries<ListCase>(LISTS).map(([name, list]) => ({ procedure: `task.${name}`, ...list }));

it.each(LIST_CASES)(
  '$procedure: 받을 수 있으면 압축해 보내고, 풀면 압축하지 않은 답과 같다 (T372)',
  async ({ procedure, input }) => {
    const { read, projectId } = await signedInApp();
    const path = pathOf(procedure, input(projectId));
    const plain = await read(path, 'identity');
    const compressed = await read(path, 'gzip, deflate, br');

    expect(plain.headers.get('content-encoding')).toBeNull();
    expect(compressed.headers.get('content-encoding')).toBe('gzip');
    for (const { status, headers } of [plain, compressed]) {
      expect(status).toBe(200);
      expect(headers.get('vary')).toContain('Origin');
      expect(headers.get('vary')).toContain('Accept-Encoding');
      expect(headers.get('cache-control')).toBe('private, no-store');
    }
    expect(new TextDecoder().decode(Bun.gunzipSync(await compressed.arrayBuffer()))).toBe(await plain.text());
  },
);

it.each([
  ['로그인한 사람', pathOf('auth.getCurrentUser', undefined)],
  ['받은 날짜를 되돌려 적는 인사이트', pathOf('task.insights', { today: '2026-07-05', days: 7 })],
  ['로그인한 사람과 목록을 한 번에 묻는 요청', `${trpcPath('auth.getCurrentUser,task.projects')}?batch=1&input=%7B%7D`],
  ['목록을 앞에 두고 한 번에 묻는 요청', `${trpcPath('task.projects,auth.getCurrentUser')}?batch=1&input=%7B%7D`],
])('%s의 답은 압축하지 않는다 (T372)', async (_name, path) => {
  const { read } = await signedInApp();
  const answer = await read(path, 'gzip');
  expect(answer.status).toBe(200);
  expect(answer.headers.get('content-encoding')).toBeNull();
});

it.each(LIST_CASES.flatMap(({ procedure, notEchoed }) => notEchoed.map((asked) => ({ procedure, ...asked }))))(
  '압축하는 답은 받은 값을 되돌려 적지 않는다: $procedure $sent (T372)',
  async ({ procedure, input, sent, status }) => {
    const { read } = await signedInApp();
    const answer = await read(pathOf(procedure, input), 'identity');
    expect(answer.status).toBe(status);
    expect(await answer.text()).not.toContain(sent);
  },
);
