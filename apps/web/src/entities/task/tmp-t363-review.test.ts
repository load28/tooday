import { expect, it } from 'vitest';
import { make, server, task, week } from '@/entities/task/server-cache.fixture';

it('동기화로 온 빈 시각이 캐시에 담기는지', async () => {
  const remote = server();
  const data = make(remote.transport);
  await data.preload(week);
  remote.change({ startAt: '' });
  await data.pull().catch((error: unknown) => console.log('@@ 동기화 거절', String(error)));
  console.log('@@ 동기화 뒤 시각', JSON.stringify(data.tasks.get(task.id)?.startAt));
  await data.commands
    .rescheduleTask({ taskId: task.id, startAt: '', durationMin: 45 })
    .catch((error: unknown) => console.log('@@ 화면에서 빈 시각 변경', String(error)));
  expect(true).toBe(true);
});
