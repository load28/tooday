import { createCollection, createLiveQueryCollection, localOnlyCollectionOptions } from '@tanstack/react-db';
import type { Task, TaskScope } from '@tooday/shared';
import { describe, expect, it, vi } from 'vitest';
import { taskQuery } from '@/entities/task/queries';
import { matchesScope, type ScopeKindRules, scopeFromSubset, scopeKey, TASK_SCOPE_KINDS } from '@/entities/task/scope';
import { make, server, task } from '@/entities/task/server-cache.fixture';

type QueriedScope = Parameters<typeof taskQuery>[1];

const range = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies QueriedScope;
const one = { kind: 'task', id: 'first-day' } as const satisfies QueriedScope;
const board = { kind: 'project', projectId: 'p2' } as const satisfies QueriedScope;
const queried: readonly QueriedScope[] = [range, one, board];

const row = (id: string, date: string, projectId: string): Task => ({ ...task, id, title: id, date, projectId });
const rows: readonly Task[] = [
  row('day-before', '2026-09-13', 'p1'),
  row('first-day', '2026-09-14', 'p2'),
  row('last-day', '2026-09-20', 'p1'),
  row('day-after', '2026-09-21', 'p2'),
];

describe('업무 범위의 종류', () => {
  it.each(queried)('$kind 조회를 열면 같은 범위로 스냅샷을 묻는다', async (scope) => {
    const remote = server();
    const data = make(remote.transport);
    const view = createLiveQueryCollection({ query: taskQuery(data, scope), startSync: true });
    try {
      await view.preload();
      await vi.waitFor(() => expect(remote.transport.snapshot).toHaveBeenCalledWith(scope, expect.any(AbortSignal)));
      const asked = vi.mocked(remote.transport.snapshot).mock.calls.map(([asked]) => asked);
      expect(asked.filter((item) => item.kind !== 'projects')).toEqual([scope]);
    } finally {
      await view.cleanup();
    }
  });

  it.each(queried)('$kind 조회가 보이는 행과 메모리의 범위 판정이 같다', async (scope) => {
    const tasks = createCollection(
      localOnlyCollectionOptions<Task, string>({ getKey: (item) => item.id, initialData: [...rows] }),
    );
    const view = createLiveQueryCollection({ query: taskQuery({ tasks }, scope), startSync: true });
    try {
      await view.preload();
      const shown = view.toArray.map((item) => item.id).sort();
      const held = rows
        .filter((item) => matchesScope(item, scope))
        .map((item) => item.id)
        .sort();
      expect(held.length).toBeGreaterThan(0);
      expect(shown).toEqual(held);
    } finally {
      await view.cleanup();
    }
  });

  it('프로젝트 목록 범위에는 업무가 들지 않는다', () => {
    expect(rows.filter((item) => matchesScope(item, { kind: 'projects' }))).toEqual([]);
  });

  it.each<{ scope: TaskScope; key: string }>([
    { scope: range, key: '["range","2026-09-14","2026-09-20"]' },
    { scope: one, key: '["task","first-day"]' },
    { scope: board, key: '["project","p2"]' },
    { scope: { kind: 'projects' }, key: 'projects' },
  ])('$scope.kind 범위의 캐시 키는 그대로다', ({ scope, key }) => {
    expect(scopeKey(scope)).toBe(key);
  });

  it('조건이 없는 조회는 범위로 읽지 않는다', () => {
    expect(() => scopeFromSubset({})).toThrow('Task 조회에는 ID, 프로젝트 ID 또는 날짜 범위가 필요합니다.');
  });

  it('종류를 더하면 그 종류의 규칙을 적기 전에는 표가 타입에 맞지 않는다', () => {
    // @ts-expect-error
    const wider: ScopeKindRules<TaskScope | { kind: 'inbox' }> = TASK_SCOPE_KINDS;
    expect(Object.keys(wider)).toEqual(['task', 'project', 'range', 'projects']);
  });
});
