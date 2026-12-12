import type { Task } from '@tooday/shared';
import { describe, expect, it, vi } from 'vitest';
import { groupBySection } from '@/features/today/day-sections';
import { timeToMin } from '@/shared/time';

vi.mock('@/shared/time', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/shared/time')>();
  return { ...actual, timeToMin: vi.fn(actual.timeToMin) };
});

function taskAt(id: string, startAt: string): Task {
  return { id, projectId: null, title: id, date: '2026-12-12', startAt, durationMin: 30, status: 'todo', version: 1 };
}

describe('groupBySection', () => {
  it('시작 시각으로 오전(~11:59)·오후(12:00~17:59)·저녁(18:00~)에 나눈다', () => {
    const tasks = ['00:00', '11:59', '12:00', '17:59', '18:00', '23:59'].map((startAt) => taskAt(startAt, startAt));

    const groups = groupBySection(tasks);

    expect(groups.morning.map((task) => task.startAt)).toEqual(['00:00', '11:59']);
    expect(groups.afternoon.map((task) => task.startAt)).toEqual(['12:00', '17:59']);
    expect(groups.evening.map((task) => task.startAt)).toEqual(['18:00', '23:59']);
  });

  it('구간 안에서는 받은 순서를 지킨다', () => {
    const tasks = [taskAt('b', '09:30'), taskAt('a', '09:30'), taskAt('c', '08:00')];

    expect(groupBySection(tasks).morning.map((task) => task.id)).toEqual(['b', 'a', 'c']);
  });

  it('태스크마다 시각을 한 번만 읽는다', () => {
    const tasks = [taskAt('a', '07:00'), taskAt('b', '13:00'), taskAt('c', '20:00'), taskAt('d', '21:00')];
    vi.mocked(timeToMin).mockClear();

    groupBySection(tasks);

    expect(timeToMin).toHaveBeenCalledTimes(tasks.length);
  });
});
