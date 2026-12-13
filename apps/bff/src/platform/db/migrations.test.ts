import { describe, expect, it } from 'bun:test';
import { sql } from 'kysely';
import type { TasksTable } from '#bff/platform/db/schema';
import { testDatabase } from '#bff/platform/db/testing';

const TASKS_TABLE_COLUMNS = {
  id: true,
  user_id: true,
  project_id: true,
  title: true,
  date: true,
  start_at: true,
  duration_min: true,
  status: true,
  position: true,
  version: true,
  sync_seq: true,
  deleted_at: true,
  created_at: true,
  updated_at: true,
} satisfies Record<keyof TasksTable, true>;

describe('마이그레이션을 끝까지 적용한 스키마', () => {
  it('tasks 테이블의 컬럼은 TasksTable 타입의 컬럼과 같다', async () => {
    const db = await testDatabase();
    const { rows } = await sql<{ column_name: string }>`
      select column_name from information_schema.columns
      where table_schema = current_schema() and table_name = 'tasks'
    `.execute(db);
    expect(rows.map((row) => row.column_name).sort()).toEqual(Object.keys(TASKS_TABLE_COLUMNS).sort());
  });
});
