import { it } from 'bun:test';
import { SqlTaskSyncReader } from '#bff/modules/task/adapters/sql';
import { IMPLEMENTATIONS, TASK_INPUT, USER_A } from '#bff/modules/task/adapters/stores.fixture';

it.each(IMPLEMENTATIONS)('$name', async ({ name, setup }) => {
  const { tasks, taskSync } = await setup();
  await tasks.create(TASK_INPUT);
  const answer = await taskSync.snapshot({ userId: USER_A, scope: { kind: 'unfinished' } as any }).catch((e: unknown) => String(e));
  console.log(`M| ${name}: 끝나지 않은 업무 1개, 답 ${JSON.stringify(answer)}`);
});
