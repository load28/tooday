import { type TaskRangeRequest, taskSnapshotResponseSchema } from '@tooday/shared';
import {
  createProjectResponseSchema,
  NATIVE_CLIENT_HEADERS,
  nativeAuthResponseSchema,
  postJson,
  type TestApp,
  trpcPath,
  unwrapTrpcData,
} from '#bff/app.fixture';

const RANGE = { from: '2026-07-02', to: '2026-07-08' };
export const TASK_INPUT = { title: '디자인 토큰 정리', projectId: null, date: '2026-07-04', startAt: '10:00', durationMin: 90 };

export function authHeader(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

export function rangePath(input: TaskRangeRequest = RANGE): string {
  return `${trpcPath('task.range')}?input=${encodeURIComponent(JSON.stringify(input))}`;
}

export async function fetchRange(app: TestApp, token: string) {
  const res = await app.request(rangePath(), { headers: authHeader(token) });
  return { res, data: await unwrapTrpcData({ res, schema: taskSnapshotResponseSchema }) };
}

export async function createProject(app: TestApp, token: string) {
  const res = await app.request(
    trpcPath('task.createProject'),
    postJson({ input: { name: 'TooDay 앱', color: 'blue' }, headers: authHeader(token) }),
  );
  const { project } = await unwrapTrpcData({ res, schema: createProjectResponseSchema });
  return project;
}

export async function createTask(app: TestApp, token: string, input: Record<string, unknown>) {
  const res = await app.request(trpcPath('task.create'), postJson({ input, headers: authHeader(token) }));
  return res;
}

export async function signupOther(app: TestApp) {
  const res = await app.request(
    trpcPath('auth.signup'),
    postJson({
      input: { email: 'other@tooday.app', password: 'tooday-pass-123', name: '아더' },
      headers: NATIVE_CLIENT_HEADERS,
    }),
  );
  const data = await unwrapTrpcData({ res, schema: nativeAuthResponseSchema });
  return { ...data, token: data.accessToken };
}

export async function updateTask(app: TestApp, token: string, input: Record<string, unknown>) {
  return app.request(trpcPath('task.update'), postJson({ input, headers: authHeader(token) }));
}
