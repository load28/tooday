import type { Kysely, RawBuilder } from 'kysely';
import { sql } from 'kysely';
import type { PruneTombstonesInput, PruneTombstonesResult, TombstonePruner } from '#bff/modules/task/ports';
import type { DatabaseSchema } from '#bff/platform/db/schema';

/**
 * tombstone 정리 (T052 C). 테이블별 한 트랜잭션에서
 * 1) deletedBefore 이전 tombstone을 최대 limit개, 그 사용자 행과 함께 잠가 고르고(SKIP LOCKED — 여러 인스턴스가 같이 돌아도
 *    겹치지 않고, 지워지는 중인 계정은 기다리지 않고 건너뛴다)
 * 2) 하드 삭제하고 3) 사용자별 최대 seq로 users.sync_pruned_seq를 올린다(GREATEST — 뒤로 가지 않음).
 *
 * 프로젝트는 살아 있는 태스크가 참조하지 않는 것만 지운다 — FK(on delete set null)가 seq 증가 없이
 * 태스크의 project_id를 바꾸면 델타에 실리지 않는 변경이 생기기 때문이다.
 */
export class SqlTombstonePruner implements TombstonePruner {
  constructor(private readonly db: Kysely<DatabaseSchema>) {}

  async pruneTombstones({ deletedBefore, limit }: PruneTombstonesInput): Promise<PruneTombstonesResult> {
    const tasks = await this.removeVictims(
      'tasks',
      sql`
        select t.id from tasks t join users u on u.id = t.user_id
        where t.deleted_at is not null and t.deleted_at < ${deletedBefore}
        order by t.deleted_at
        limit ${limit}
        for no key update of u skip locked
        for update of t skip locked
      `,
    );
    const projects = await this.removeVictims(
      'projects',
      sql`
        select p.id from projects p join users u on u.id = p.user_id
        where p.deleted_at is not null and p.deleted_at < ${deletedBefore}
          and not exists (
            select 1 from tasks x where x.user_id = p.user_id and x.project_id = p.id and x.deleted_at is null
          )
        order by p.deleted_at
        limit ${limit}
        for no key update of u skip locked
        for update of p skip locked
      `,
    );
    return { tasks, projects };
  }

  private removeVictims(table: 'tasks' | 'projects', victims: RawBuilder<unknown>): Promise<number> {
    return this.db.transaction().execute(async (trx) => {
      const { rows } = await sql<{ count: number }>`
        with victims as (${victims}), removed as (
          delete from ${sql.table(table)} r using victims v where r.id = v.id
          returning r.user_id, r.sync_seq
        ), bumped as (
          update users u set sync_pruned_seq = greatest(u.sync_pruned_seq, m.max_seq)
          from (select user_id, max(sync_seq) as max_seq from removed group by user_id) m
          where u.id = m.user_id
          returning u.id
        )
        select count(*)::int as count from removed
      `.execute(trx);
      return rows[0]?.count ?? 0;
    });
  }
}
