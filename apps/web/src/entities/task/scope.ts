import { and, eq, extractSimpleComparisons, gte, type IR, type LoadSubsetOptions, lte, type Ref } from '@tanstack/react-db';
import type { Task, TaskScope } from '@tooday/shared';

type ScopeByKind<S extends { kind: string }> = { [T in S as T['kind']]: T };
type Comparison = (field: 'id' | 'projectId' | 'date', operator: 'eq' | 'gte' | 'lte') => string | undefined;

interface Lookup<S> {
  where(task: Ref<Task>, scope: S): IR.BasicExpression<boolean>;
  read(value: Comparison): S | undefined;
}

interface KindRule<S> {
  key(scope: S): string;
  matches(task: Task, scope: S): boolean;
  lookup: Lookup<S> | null;
}

export type ScopeKindRules<S extends { kind: string }> = {
  [K in keyof ScopeByKind<S>]: KindRule<ScopeByKind<S>[K]>;
};

export const TASK_SCOPE_KINDS = {
  task: {
    key: (scope) => JSON.stringify(['task', scope.id]),
    matches: (task, scope) => task.id === scope.id,
    lookup: {
      where: (task, scope) => eq(task.id, scope.id),
      read: (value) => {
        const id = value('id', 'eq');
        return id === undefined ? undefined : { kind: 'task', id };
      },
    },
  },
  project: {
    key: (scope) => JSON.stringify(['project', scope.projectId]),
    matches: (task, scope) => task.projectId === scope.projectId,
    lookup: {
      where: (task, scope) => eq(task.projectId, scope.projectId),
      read: (value) => {
        const projectId = value('projectId', 'eq');
        return projectId === undefined ? undefined : { kind: 'project', projectId };
      },
    },
  },
  range: {
    key: (scope) => JSON.stringify(['range', scope.from, scope.to]),
    matches: (task, scope) => task.date >= scope.from && task.date <= scope.to,
    lookup: {
      where: (task, scope) => and(gte(task.date, scope.from), lte(task.date, scope.to)),
      read: (value) => {
        const from = value('date', 'gte');
        const to = value('date', 'lte');
        return from === undefined || to === undefined ? undefined : { kind: 'range', from, to };
      },
    },
  },
  projects: {
    key: () => 'projects',
    matches: () => false,
    lookup: null,
  },
} satisfies ScopeKindRules<TaskScope>;

type Kind = TaskScope['kind'];
type Scopes = ScopeByKind<TaskScope>;
type QueriedKind = { [K in Kind]: (typeof TASK_SCOPE_KINDS)[K]['lookup'] extends null ? never : K }[Kind];
export type QueriedScope = Scopes[QueriedKind];

const rules: ScopeKindRules<TaskScope> = TASK_SCOPE_KINDS;
const lookups: { [K in QueriedKind]: { lookup: Lookup<Scopes[K]> } } = TASK_SCOPE_KINDS;

export type NarrowedScope<K extends Kind> = Scopes[K] & { kind: K };

function keyOf<K extends Kind>(scope: NarrowedScope<K>): string {
  return rules[scope.kind].key(scope);
}

function matchesOf<K extends Kind>(task: Task, scope: NarrowedScope<K>): boolean {
  return rules[scope.kind].matches(task, scope);
}

function whereOf<K extends QueriedKind>(task: Ref<Task>, scope: NarrowedScope<K>): IR.BasicExpression<boolean> {
  return lookups[scope.kind].lookup.where(task, scope);
}

export function scopeKey(scope: TaskScope): string {
  return keyOf(scope);
}

export function matchesScope(task: Task, scope: TaskScope): boolean {
  return matchesOf(task, scope);
}

export function matchesAny(task: Task, scopes: readonly TaskScope[]): boolean {
  return scopes.some((scope) => matchesScope(task, scope));
}

export function scopeWhere(task: Ref<Task>, scope: QueriedScope): IR.BasicExpression<boolean> {
  return whereOf(task, scope);
}

/** 허용한 조회 계약만 번역한다. 지원하지 않는 식을 전체 다운로드로 조용히 바꾸지 않는다. */
export function scopeFromSubset(options: LoadSubsetOptions): TaskScope {
  const comparisons = extractSimpleComparisons(options.where);
  const value: Comparison = (field, operator) => {
    const candidate: unknown = comparisons.find(
      (item) => item.field.length === 1 && item.field[0] === field && item.operator === operator,
    )?.value;
    return typeof candidate === 'string' ? candidate : undefined;
  };
  for (const { lookup } of Object.values(rules)) {
    const scope = lookup?.read(value);
    if (scope !== undefined) return scope;
  }
  throw new Error('Task 조회에는 ID, 프로젝트 ID 또는 날짜 범위가 필요합니다.');
}
