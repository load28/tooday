import { createTaskRequestSchema, updateTaskRequestSchema } from '@tooday/shared';
import { TRPCClientError } from '@trpc/client';
import * as v from 'valibot';
import { expect, it, vi } from 'vitest';
import { retryIdempotent } from '@/app/idempotent-retry';
import { taskHydrationSchema } from '@/entities/task/hydration';
import { make, project, seed, server, task } from '@/entities/task/server-cache.fixture';

const ID = '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b';
const badRequest = () =>
  TRPCClientError.from({ error: { message: 'x', code: -32600, data: { code: 'BAD_REQUEST', httpStatus: 400 } } } as never);
const checked = <T>(schema: v.GenericSchema, input: unknown, go: () => T): T => {
  if (!v.is(schema, input)) throw badRequest();
  return go();
};

it('거절된 수정 뒤의 요청이 나가고, 낙관적 변경만 되돌린다', async () => {
  const remote = server();
  const inner = remote.transport.update;
  const update = vi.fn<typeof inner>(async (input, signal) =>
    checked(updateTaskRequestSchema, { ...input, id: ID }, () => inner(input, signal)),
  );
  remote.transport.update = update;
  const data = make(remote.transport);
  await data.preload({ kind: 'range', from: '2026-09-14', to: '2026-09-20' });
  const a = data.commands.moveTaskToDate({ taskId: 't1', date: '2026-02-30' });
  const rejected = expect(a).rejects.toThrow('x');
  const b = data.commands.renameTask({ taskId: 't1', title: '다음 요청' });
  await rejected;
  await b;
  expect(update).toHaveBeenCalledTimes(2);
  expect(data.tasks.get('t1')).toMatchObject({ date: task.date, title: '다음 요청' });
});

it('거절된 생성은 한 번만 보내고 다음 생성이 나간다', async () => {
  const remote = server();
  const inner = remote.transport.create;
  const sent = vi.fn();
  remote.transport.create = (input, signal) =>
    retryIdempotent(
      async () => {
        sent(input.date);
        return checked(createTaskRequestSchema, input, () => inner(input, signal));
      },
      { signal, baseDelayMs: 1 },
    );
  const data = make(remote.transport);
  const input = { id: ID, title: 'a', projectId: null, startAt: '09:00', durationMin: 30 };
  await expect(data.commands.createTask({ ...input, date: '2026-02-30' })).rejects.toThrow('x');
  await data.commands.createTask({ ...input, date: '2026-02-28' });
  expect(sent.mock.calls).toEqual([['2026-02-30'], ['2026-02-28']]);
});

it('저장된 없는 날의 업무를 SSR 값으로 받고 다른 칸을 고친다', async () => {
  const scope = { kind: 'range', from: '2026-02-26', to: '2026-03-04' } as const;
  const stored = { ...task, date: '2026-02-30' };
  const initial = v.parse(taskHydrationSchema, { ...seed, tasks: [stored], projects: [project], scopes: [{ kind: 'projects' }, scope] });
  const remote = server(10);
  remote.change({ date: '2026-02-30' });
  const data = make(remote.transport, { initial });
  await data.preload(scope);
  await data.commands.renameTask({ taskId: 't1', title: '새 제목' });
  await data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
  expect(data.tasks.get('t1')).toMatchObject({ date: '2026-02-30', title: '새 제목', status: 'done' });
});
