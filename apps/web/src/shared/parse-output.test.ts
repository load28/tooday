import { inspect } from 'node:util';
import { taskSchema } from '@tooday/shared';
import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import { parseOutput } from '@/shared/parse-output';

const task = {
  id: 't1',
  projectId: null,
  title: '회의',
  date: '2026-09-16',
  startAt: '09:00',
  durationMin: 30,
  status: 'todo',
  version: 1,
};

function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('오류가 나지 않았습니다.');
}

describe('parseOutput (T240)', () => {
  it.each([
    { field: 'date', value: 'mark-date', problem: 'date: iso_date' },
    { field: 'status', value: 'mark-status', problem: 'status: picklist' },
    { field: 'title', value: { text: 'mark-title' }, problem: 'title: string' },
  ])('틀린 칸 $field: 칸과 규칙 이름만 담아 던진다', ({ field, value, problem }) => {
    const error = thrownBy(() => parseOutput('task', taskSchema, { ...task, title: 'mark-title', [field]: value }));

    expect(error).toHaveProperty('message', `task 스키마에 맞지 않습니다: ${problem}`);
    expect(inspect(error, { depth: null, showHidden: true, getters: true })).not.toContain('mark-');
  });

  it('틀린 칸이 여럿이면 모두 적는다', () => {
    expect(() => parseOutput('task', taskSchema, { ...task, date: 'x', version: 0 })).toThrow(
      'date: iso_date, version: min_value',
    );
  });

  it('값 전체가 틀리면 칸 대신 전체라고 적는다', () => {
    expect(() => parseOutput('task', taskSchema, 'mark-value')).toThrow('task 스키마에 맞지 않습니다: (전체): object');
  });

  it('맞는 값은 스키마가 낸 결과를 돌려준다', () => {
    expect(parseOutput('task', taskSchema, { ...task, extra: 1 })).toEqual(task);
    expect(parseOutput('trimmed', v.pipe(v.string(), v.trim()), ' a ')).toBe('a');
  });
});
