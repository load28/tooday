import { describe, expect, it } from 'bun:test';
import { PROJECT_COLORS, TASK_STATUSES } from '@tooday/shared';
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
  audit_events: {
    id: 'NO',
    event: 'NO',
    user_id: 'NO',
    request_id: 'YES',
    occurred_at: 'NO',
  },
} satisfies { [Table in keyof DatabaseSchema]: ColumnNullability<Selectable<DatabaseSchema[Table]>> };

const SCHEMA_INDEXES = {
  audit_events_pkey: 'CREATE UNIQUE INDEX audit_events_pkey ON public.audit_events USING btree (id)',
  audit_events_user_id_occurred_at:
    'CREATE INDEX audit_events_user_id_occurred_at ON public.audit_events USING btree (user_id, occurred_at)',
  projects_deleted_at:
    'CREATE INDEX projects_deleted_at ON public.projects USING btree (deleted_at) WHERE (deleted_at IS NOT NULL)',
  projects_pkey: 'CREATE UNIQUE INDEX projects_pkey ON public.projects USING btree (id)',
  projects_user_id_position: 'CREATE INDEX projects_user_id_position ON public.projects USING btree (user_id, "position")',
  projects_user_id_sync_seq: 'CREATE INDEX projects_user_id_sync_seq ON public.projects USING btree (user_id, sync_seq)',
  refresh_tokens_session_id: 'CREATE INDEX refresh_tokens_session_id ON public.refresh_tokens USING btree (session_id)',
  sessions_expires_at: 'CREATE INDEX sessions_expires_at ON public.refresh_tokens USING btree (expires_at)',
  sessions_pkey: 'CREATE UNIQUE INDEX sessions_pkey ON public.refresh_tokens USING btree (token_hash)',
  sessions_user_id: 'CREATE INDEX sessions_user_id ON public.refresh_tokens USING btree (user_id)',
  sync_counters_pkey: 'CREATE UNIQUE INDEX sync_counters_pkey ON public.sync_counters USING btree (user_id)',
  tasks_deleted_at: 'CREATE INDEX tasks_deleted_at ON public.tasks USING btree (deleted_at) WHERE (deleted_at IS NOT NULL)',
  tasks_pkey: 'CREATE UNIQUE INDEX tasks_pkey ON public.tasks USING btree (id)',
  tasks_user_id_date_start_at: 'CREATE INDEX tasks_user_id_date_start_at ON public.tasks USING btree (user_id, date, start_at)',
  tasks_user_id_position: 'CREATE INDEX tasks_user_id_position ON public.tasks USING btree (user_id, "position")',
  tasks_user_id_project_id_status:
    'CREATE INDEX tasks_user_id_project_id_status ON public.tasks USING btree (user_id, project_id, status)',
  tasks_user_id_sync_seq: 'CREATE INDEX tasks_user_id_sync_seq ON public.tasks USING btree (user_id, sync_seq)',
  users_email_key: 'CREATE UNIQUE INDEX users_email_key ON public.users USING btree (email)',
  users_pkey: 'CREATE UNIQUE INDEX users_pkey ON public.users USING btree (id)',
};

const oneOf = (column: string, values: readonly string[]) =>
  `CHECK ((${column} = ANY (ARRAY[${values.map((value) => `'${value}'::text`).join(', ')}])))`;

const SCHEMA_CONSTRAINTS = {
  projects_color_valid: oneOf('color', PROJECT_COLORS),
  projects_name_not_empty: 'CHECK ((length(name) > 0))',
  projects_user_id_fkey: 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE',
  sessions_user_id_fkey: 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE',
  sync_counters_user_id_fkey: 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE',
  tasks_date_format: "CHECK ((date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'::text))",
  tasks_duration_min_positive: 'CHECK ((duration_min > 0))',
  tasks_project_id_fkey: 'FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL',
  tasks_start_at_format: "CHECK ((start_at ~ '^[0-2][0-9]:[0-5][0-9]$'::text))",
  tasks_status_valid: oneOf('status', TASK_STATUSES),
  tasks_title_not_empty: 'CHECK ((length(title) > 0))',
  tasks_user_id_fkey: 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE',
  users_email_lowercase: 'CHECK ((email = lower(email)))',
};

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

  it('인덱스는 이름과 정의까지 목록과 같다', async () => {
    const db = await testDatabase();
    const { rows } = await sql<{ indexname: string; indexdef: string }>`
      select indexname, indexdef from pg_indexes
      where schemaname = current_schema()
        and tablename not in (${DEFAULT_MIGRATION_TABLE}, ${DEFAULT_MIGRATION_LOCK_TABLE})
    `.execute(db);
    expect(Object.fromEntries(rows.map((row) => [row.indexname, row.indexdef]))).toEqual(SCHEMA_INDEXES);
  });

  it('CHECK·외래 키 제약은 정의까지 목록과 같고, 값 목록 CHECK는 @tooday/shared의 허용값과 같다', async () => {
    const db = await testDatabase();
    const { rows } = await sql<{ conname: string; definition: string }>`
      select conname, pg_get_constraintdef(oid) as definition from pg_constraint
      where connamespace = current_schema()::regnamespace and contype in ('c', 'f')
    `.execute(db);
    expect(Object.fromEntries(rows.map((row) => [row.conname, row.definition]))).toEqual(SCHEMA_CONSTRAINTS);
  });
});

const APP_PRIVILEGES = {
  users: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  refresh_tokens: ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'],
  projects: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  tasks: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  sync_counters: ['SELECT', 'INSERT', 'UPDATE'],
  audit_events: ['INSERT'],
  [DEFAULT_MIGRATION_TABLE]: ['SELECT'],
  [DEFAULT_MIGRATION_LOCK_TABLE]: [],
} satisfies Record<keyof DatabaseSchema | typeof DEFAULT_MIGRATION_TABLE | typeof DEFAULT_MIGRATION_LOCK_TABLE, readonly string[]>;

describe('앱 역할 tooday_app', () => {
  it('표마다 가진 권한은 목록과 같다', async () => {
    const db = await testDatabase();
    const { rows } = await sql<{ relation: string; privileges: string[] }>`
      select c.relname as relation, array(
        select privilege from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'])
          with ordinality as p(privilege, position)
        where has_table_privilege('tooday_app', c.oid, privilege) order by position
      ) as privileges
      from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind not in ('i', 'I', 'c', 't')
    `.execute(db);
    expect(Object.fromEntries(rows.map((row) => [row.relation, row.privileges]))).toEqual(APP_PRIVILEGES);
  });

  it('권한을 받은 대상은 public 스키마와 그 표뿐이고 가진 것은 없다', async () => {
    const db = await testDatabase();
    const { rows } = await sql<{ object: string; deptype: string }>`
      select pg_describe_object(classid, objid, objsubid) as object, deptype from pg_shdepend
      where refclassid = 'pg_authid'::regclass and refobjid = 'tooday_app'::regrole
        and dbid in (0, (select oid from pg_database where datname = current_database()))
      order by object
    `.execute(db);
    console.log(JSON.stringify(rows));
    const tables = Object.entries(APP_PRIVILEGES).filter(([, privileges]) => privileges.length > 0);
    expect(rows).toEqual(
      ['schema public', ...tables.map(([table]) => `table ${table}`)].sort().map((object) => ({ object, deptype: 'a' })),
    );
  });

  it('로그인하지 못하고 다른 역할에 속하지 않는다', async () => {
    const db = await testDatabase();
    const { rows } = await sql`
      select rolsuper, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolbypassrls,
        array(select roleid::regrole::text from pg_auth_members where member = r.oid) as member_of,
        has_schema_privilege(oid, 'public', 'create') as can_create
      from pg_roles r where rolname = 'tooday_app'
    `.execute(db);
    expect(rows).toEqual([
      {
        rolsuper: false,
        rolcreaterole: false,
        rolcreatedb: false,
        rolcanlogin: false,
        rolreplication: false,
        rolbypassrls: false,
        member_of: [],
        can_create: false,
      },
    ]);
  });

  it.each([
    'select * from audit_events',
    'update audit_events set event = event',
    'delete from audit_events',
    'truncate audit_events',
    'drop table audit_events',
    'alter table audit_events disable trigger all',
    'truncate users cascade',
    'create table planted (id int)',
    'delete from kysely_migration',
    'grant delete on audit_events to tooday_app',
    'set role postgres',
    'create role planted',
  ])('거부된다: %s', async (statement) => {
    const db = await testDatabase();
    const failure = await sql.raw(statement).execute(db).then(() => null, (error) => ({ code: error.code, message: error.message }));
    console.log(statement, JSON.stringify(failure));
    expect(failure?.code).toBe('42501');
  });
});
