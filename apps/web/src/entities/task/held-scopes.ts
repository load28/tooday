import type { Task, TaskScope } from '@tooday/shared';
import { matchesScope, scopeKey } from '@/entities/task/scope';

interface HeldScope {
  scope: TaskScope;
  refs: number;
  loaded: boolean;
  outdated: boolean;
  readyByAsker: WeakMap<object, Promise<void>>;
  pending?: Promise<void>;
  expiry?: ReturnType<typeof setTimeout>;
}

interface HeldScopesSource<Answer> {
  gcTime: number;
  signal: AbortSignal;
  isAnswered(scope: TaskScope): boolean;
  onAnswered(): void;
  fetch(scope: TaskScope): Promise<Answer>;
  install(answer: Answer): Promise<void>;
  onExpire(): void;
}

export interface ScopeHold {
  ready: true | Promise<void>;
  release(): void;
}

export function createHeldScopes<Answer>(
  { gcTime, signal, isAnswered, onAnswered, fetch, install, onExpire }: HeldScopesSource<Answer>,
  initial: readonly TaskScope[] = [],
) {
  const held = new Map<string, HeldScope>();

  const isHeld = (entry: HeldScope): boolean => !signal.aborted && held.get(scopeKey(entry.scope)) === entry;

  function entryFor(scope: TaskScope): HeldScope {
    const key = scopeKey(scope);
    const entry = held.get(key) ?? { scope, refs: 0, loaded: false, outdated: false, readyByAsker: new WeakMap() };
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

  async function read(entry: HeldScope): Promise<void> {
    do {
      entry.outdated = false;
      const snapshot = await fetch(entry.scope);
      if (!isHeld(entry)) return;
      await install(snapshot);
    } while (entry.outdated);
    markLoaded(entry.scope);
  }

  function load(entry: HeldScope): Promise<void> {
    entry.pending ??= read(entry).finally(() => {
      entry.pending = undefined;
      expireLater(entry);
    });
    return entry.pending;
  }

  function readyFor(entry: HeldScope, asker: object): Promise<void> {
    const ready = entry.readyByAsker.get(asker) ?? load(entry);
    entry.readyByAsker.set(asker, ready);
    return ready;
  }

  for (const scope of initial) {
    const entry = entryFor(scope);
    entry.loaded = true;
    expireLater(entry);
  }

  return {
    covers: (task: Task): boolean => [...held.values()].some(({ scope }) => matchesScope(task, scope)),
    loaded: (): TaskScope[] => [...held.values()].filter((entry) => entry.loaded).map(({ scope }) => scope),
    hold(scope: TaskScope, asker: object): ScopeHold {
      const entry = entryFor(scope);
      entry.refs++;
      clearTimeout(entry.expiry);
      if (!entry.loaded && isAnswered(scope)) {
        entry.loaded = true;
        onAnswered();
      }
      return {
        ready: entry.loaded ? true : readyFor(entry, asker),
        release() {
          entry.refs--;
          expireLater(entry);
        },
      };
    },
    readPendingAgain(): void {
      for (const entry of held.values()) if (entry.pending) entry.outdated = true;
    },
    clear(): void {
      for (const entry of held.values()) clearTimeout(entry.expiry);
      held.clear();
    },
  };
}
