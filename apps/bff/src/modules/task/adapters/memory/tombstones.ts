import type { InMemoryTaskDatabase, RowColumns } from '#bff/modules/task/adapters/memory/database';
import type { PruneTombstonesInput, PruneTombstonesResult, TombstonePruner } from '#bff/modules/task/ports';

/** 정리 대상 tombstone을 삭제 시각 순으로 최대 limit개 고른다 */
function pickTombstones<Row extends RowColumns>(
  rows: ReadonlyMap<string, Row>,
  { deletedBefore, limit }: PruneTombstonesInput,
): Row[] {
  const cutoff = deletedBefore.getTime();
  return [...rows.values()]
    .filter((row) => row.deletedAt !== null && row.deletedAt < cutoff)
    .sort((a, b) => (a.deletedAt ?? 0) - (b.deletedAt ?? 0))
    .slice(0, limit);
}

/** 메모리 tombstone 정리 — SqlTombstonePruner와 같은 규칙 (T052 C) */
export class InMemoryTombstonePruner implements TombstonePruner {
  constructor(private readonly db: InMemoryTaskDatabase) {}

  async pruneTombstones(input: PruneTombstonesInput): Promise<PruneTombstonesResult> {
    const { tasks, projects } = this.db.tables;
    const removedTasks = this.removeVictims(tasks, pickTombstones(tasks, input));
    const referenced = new Set([...tasks.values()].filter((task) => task.deletedAt === null).map((task) => task.projectId));
    const orphans = pickTombstones(projects, input).filter((project) => !referenced.has(project.id));
    return { tasks: removedTasks, projects: this.removeVictims(projects, orphans) };
  }

  private removeVictims(rows: Map<string, RowColumns>, victims: readonly RowColumns[]): number {
    for (const { id, userId, syncSeq } of victims) {
      rows.delete(id);
      this.db.raisePrunedSyncSeq(userId, syncSeq);
    }
    return victims.length;
  }
}
