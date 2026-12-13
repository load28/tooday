import { describe, expect, it } from 'bun:test';
import type { Selectable } from 'kysely';
import { sql } from 'kysely';
import { DEFAULT_MIGRATION_LOCK_TABLE, DEFAULT_MIGRATION_TABLE } from 'kysely/migration';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { testDatabase } from '#bff/platform/db/testing';

type ColumnNullability<Row> = { [Column in keyof Row]-?: null extends Row[Column] ? 'YES' : 'NO' };

const SCHEMA_COLUMNS = {
  users: {
    id: 'NO',
    email: 'NO',
    name: 'NO',
    password_hash: 'NO',
    sessions_valid_after: 'YES',
    sync_pruned_seq: 'NO',
    created_at: 'NO',
    updated_at: 'NO',
  },
  refresh_tokens: {
    token_hash: 'NO',
    user_id: 'NO',
    session_id: 'NO',
    expires_at: 'NO',
    absolute_expires_at: 'NO',
    superseded_at: 'YES',
    session_created_at: 'NO',
    created_at: 'NO',
  },
  projects: {
    id: 'NO',
    user_id: 'NO',
    name: 'NO',
    color: 'NO',
    position: 'NO',
    sync_seq: 'NO',
    deleted_at: 'YES',
    created_at: 'NO',
    updated_at: 'NO',
  },
  tasks: {
    id: 'NO',
    user_id: 'NO',
    project_id: 'YES',
    title: 'NO',
    date: 'NO',
    start_at: 'NO',
    duration_min: 'NO',
    status: 'NO',
    position: 'NO',
    version: 'NO',
    sync_seq: 'NO',
    deleted_at: 'YES',
    created_at: 'NO',
    updated_at: 'NO',
  },
  sync_counters: {
    user_id: 'NO',
    seq: 'NO',
  },
} satisfies { [Table in keyof DatabaseSchema]: ColumnNullability<Selectable<DatabaseSchema[Table]>> };

describe('마이그레이션을 끝까지 적용한 스키마', () => {
  it('테이블·컬럼·NULL 허용 여부는 DatabaseSchema 타입과 같다', async () => {
    const db = await testDatabase();
    const { rows } = await sql<{ table_name: string; column_name: string; is_nullable: string }>`
      select table_name, column_name, is_nullable from information_schema.columns
      where table_schema = current_schema()
        and table_name not in (${DEFAULT_MIGRATION_TABLE}, ${DEFAULT_MIGRATION_LOCK_TABLE})
    `.execute(db);
    const actual: Record<string, Record<string, string>> = {};
    for (const { table_name, column_name, is_nullable } of rows) {
      actual[table_name] = { ...actual[table_name], [column_name]: is_nullable };
    }
    expect(actual).toEqual(SCHEMA_COLUMNS);
  });
});
