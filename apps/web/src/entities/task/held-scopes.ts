import type { Task, TaskRangeResponse, TaskScope } from '@tooday/shared';
import { matchesScope, scopeKey } from '@/entities/task/scope';

interface HeldScope {
  scope: TaskScope;
  refs: number;
  loaded: boolean;
  pending?: Promise<void>;
  expiry?: ReturnType<typeof setTimeout>;
}

interface HeldScopesSource {
  gcTime: number;
  signal: AbortSignal;
  read(operation: () => Promise<void>): Promise<void>;
  fetch(scope: TaskScope): Promise<TaskRangeResponse>;
  install(snapshot: TaskRangeResponse): Promise<void>;
  onExpire(): void;
}

export interface ScopeHold {
  ready: true | Promise<void>;
  release(): void;
}

export function createHeldScopes(
  { gcTime, signal, read, fetch, install, onExpire }: HeldScopesSource,
  initial: readonly TaskScope[] = [],
) {
  const held = new Map<string, HeldScope>();

  const isHeld = (entry: HeldScope): boolean => !signal.aborted && held.get(scopeKey(entry.scope)) === entry;

  function entryFor(scope: TaskScope): HeldScope {
    const key = scopeKey(scope);
    const entry = held.get(key) ?? { scope, refs: 0, loaded: false };
    held.set(key, entry);
    return entry;
  }

  function markLoaded(scope: TaskScope) {
    const entry = held.get(scopeKey(scope));
    if (entry) entry.loaded = true;
  }

  function expireLater(entry: HeldScope) {
    clearTimeout(entry.expiry);
    if (entry.refs > 0 || !isHeld(entry)) return;
    entry.expiry = setTimeout(() => {
      held.delete(scopeKey(entry.scope));
      onExpire();
    }, gcTime);
  }

  function load(entry: HeldScope): Promise<void> {
    entry.pending ??= read(async () => {
      const snapshot = await fetch(entry.scope);
      if (!isHeld(entry)) return;
      await install(snapshot);
      markLoaded(entry.scope);
    }).finally(() => {
      entry.pending = undefined;
      expireLater(entry);
    });
    return entry.pending;
  }

  for (const scope of initial) {
    const entry = entryFor(scope);
    entry.loaded = true;
    expireLater(entry);
  }

  return {
    covers: (task: Task): boolean => [...held.values()].some(({ scope }) => matchesScope(task, scope)),
    loaded: (): TaskScope[] => [...held.values()].filter((entry) => entry.loaded).map(({ scope }) => scope),
    hold(scope: TaskScope): ScopeHold {
      const entry = entryFor(scope);
      entry.refs++;
      clearTimeout(entry.expiry);
      return {
        ready: entry.loaded ? true : load(entry),
        release() {
          entry.refs--;
          expireLater(entry);
        },
      };
    },
    clear(): void {
      for (const entry of held.values()) clearTimeout(entry.expiry);
      held.clear();
    },
  };
}
