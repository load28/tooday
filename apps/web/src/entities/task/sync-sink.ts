import type { SyncConfig } from '@tanstack/react-db';
import type { Project, Task } from '@tooday/shared';

/** 컬렉션 sync 파라미터 중 행 반영에 쓰는 부분만. */
export type SinkWriter<T extends object> = Pick<Parameters<SyncConfig<T, string>['sync']>[0], 'begin' | 'write' | 'commit'>;

/**
 * sink 참조와 원본에 들어간 키·마지막 표식(태스크는 version, 프로젝트는 syncSeq)을 함께 관리한다.
 * accepts가 표식 게이트다 — 새 표식이 마지막 표식을 대신할 수 있을 때만 반영한다.
 */
function createTrackedSink<T extends { id: string }>(accepts: (mark: number, last: number | undefined) => boolean) {
  let sink: SinkWriter<T> | undefined;
  const marks = new Map<string, number>();
  const keys = new Set<string>();

  return {
    /** 현재 sink. 비동기 작업이 같은 sink에 대해 끝났는지 비교하는 데 쓴다. */
    get sink() {
      return sink;
    },
    attach(next: SinkWriter<T>) {
      sink = next;
    },
    detach() {
      sink = undefined;
      marks.clear();
      keys.clear();
    },
    has: (id: string) => keys.has(id),
    keys: () => [...keys],
    /** SSR 행을 게이트 없이 넣는다. 빈 배열도 빈 트랜잭션으로 커밋하며 커밋을 기다리지 않는다. */
    seed(rows: readonly T[], markOf: (row: T) => number) {
      if (!sink) return;
      sink.begin();
      for (const row of rows) {
        sink.write({ type: 'insert', value: row });
        keys.add(row.id);
        marks.set(row.id, markOf(row));
      }
      sink.commit();
    },
    async apply(rows: readonly T[], markOf: (row: T) => number): Promise<void> {
      if (!sink || rows.length === 0) return;
      const accepted = rows.filter((row) => accepts(markOf(row), marks.get(row.id)));
      if (accepted.length === 0) return;
      sink.begin();
      for (const row of accepted) {
        sink.write({ type: keys.has(row.id) ? 'update' : 'insert', value: row });
        marks.set(row.id, markOf(row));
        keys.add(row.id);
      }
      await sink.commit();
    },
    /** 서버 삭제 표식. 표식도 기억해 늦은 스냅샷의 부활을 막는다. 원본에 없는 키면 쓰지 않는다. */
    async remove(id: string, mark: number): Promise<void> {
      if (!sink || !accepts(mark, marks.get(id))) return;
      marks.set(id, mark);
      if (!keys.delete(id)) return;
      sink.begin();
      sink.write({ type: 'delete', key: id });
      await sink.commit();
    },
    /**
     * 서버 삭제가 아닌 제거(범위 해제·재동기화에서 빠진 행). 표식을 지워 같은 표식도 다시 들어올 수 있게 한다.
     * 반환한 커밋을 기다릴지는 호출자가 정한다. sink가 없거나 ids가 비면 트랜잭션을 열지 않고 undefined를 돌려준다
     * — 호출자가 그때는 기다리지 않을 수 있게.
     */
    evict(ids: readonly string[]): Promise<unknown> | undefined {
      if (!sink || ids.length === 0) return undefined;
      sink.begin();
      for (const id of ids) {
        if (!keys.delete(id)) continue;
        marks.delete(id);
        sink.write({ type: 'delete', key: id });
      }
      return Promise.resolve(sink.commit());
    },
  };
}

/** 태스크 원본: version이 마지막 수신보다 클 때만 반영한다. */
export function createTaskSink() {
  const base = createTrackedSink<Task>((version, last) => version > (last ?? 0));
  const versionOf = (task: Task) => task.version;
  return {
    ...base,
    get sink() {
      return base.sink;
    },
    seed: (rows: readonly Task[]) => base.seed(rows, versionOf),
    apply: (rows: readonly Task[]) => base.apply(rows, versionOf),
  };
}

/** 프로젝트 원본: 행에 버전이 없어 받은 syncSeq가 마지막 이상이면 반영한다. */
export function createProjectSink() {
  const base = createTrackedSink<Project>((seq, last) => seq >= (last ?? -1));
  return {
    ...base,
    get sink() {
      return base.sink;
    },
    seed: (rows: readonly Project[], seq: number) => base.seed(rows, () => seq),
    apply: (rows: readonly Project[], seq: number) => base.apply(rows, () => seq),
  };
}

export type TaskSink = ReturnType<typeof createTaskSink>;
export type ProjectSink = ReturnType<typeof createProjectSink>;
