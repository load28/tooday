import { createCollection, createLiveQueryCollection, localOnlyCollectionOptions } from '@tanstack/react-db';
import type { Task } from '@tooday/shared';
import { describe, expect, it } from 'vitest';
import { taskQuery } from '@/entities/task/queries';

const base = { projectId: 'p1', durationMin: 30, status: 'todo', version: 1 } as const;
const task = (id: string, date: string, startAt: string): Task => ({ ...base, id, title: id, date, startAt });

describe('taskQuery 표시 순서', () => {
  it('범위와 프로젝트 조회는 날짜, 시작 시각 순이고 바뀐 행도 제자리로 옮긴다', async () => {
    const tasks = createCollection(
      localOnlyCollectionOptions<Task, string>({
        getKey: (row) => row.id,
        initialData: [
          task('late', '2026-07-02', '18:00'),
          task('noon', '2026-07-01', '12:00'),
          task('dawn', '2026-07-02', '06:30'),
          task('morning', '2026-07-01', '09:05'),
        ],
      }),
    );
    const week = createLiveQueryCollection({
      query: taskQuery({ tasks }, { kind: 'range', from: '2026-07-01', to: '2026-07-07' }),
      startSync: true,
    });
    const board = createLiveQueryCollection({
      query: taskQuery({ tasks }, { kind: 'project', projectId: 'p1' }),
      startSync: true,
    });
    await week.preload();
    await board.preload();
    expect(week.toArray.map((row) => row.id)).toEqual(['morning', 'noon', 'dawn', 'late']);
    expect(board.toArray.map((row) => row.id)).toEqual(['morning', 'noon', 'dawn', 'late']);

    tasks.update('late', (draft) => {
      draft.date = '2026-07-01';
      draft.startAt = '08:00';
    });
    tasks.insert(task('night', '2026-07-01', '23:59'));
    expect(week.toArray.map((row) => row.id)).toEqual(['late', 'morning', 'noon', 'night', 'dawn']);
    expect(board.toArray.map((row) => row.id)).toEqual(['late', 'morning', 'noon', 'night', 'dawn']);
  });
});
