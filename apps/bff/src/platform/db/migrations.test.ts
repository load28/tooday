import { describe, expect, it } from 'bun:test';
import { PROJECT_COLORS, TASK_STATUSES } from '@tooday/shared';
import type { Selectable } from 'kysely';
import { sql } from 'kysely';
import { DEFAULT_MIGRATION_LOCK_TABLE, DEFAULT_MIGRATION_TABLE } from 'kysely/migration';
import pg from 'pg';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { ownerDatabase, pgTestUrl, testDatabase } from '#bff/platform/db/testing';
import { rejectionOf } from '#bff/platform/testing';

type ColumnNullability<Row> = { [Column in keyof Row]-?: null extends Row[Column] ? 'YES' : 'NO' };

const SCHEMA_COLUMNS = {
  users: {
    id: 'NO',
    email: 'NO',
    name: 'NO',
    password_hash: 'NO',
    sessions_valid_after: 'YES',
    signup_key: 'YES',
    sync_pruned_seq: 'NO',
    created_at: 'NO',
    updated_at: 'NO',
  },
  refresh_tokens: {
    token_hash: 'NO',
    user_id: 'NO',
    session_id: 'NO',
    parent_session_id: 'YES',
    expires_at: 'NO',
    absolute_expires_at: 'NO',
    superseded_at: 'YES',
    successor_seed: 'YES',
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
  web_tickets: {
    ticket_hash: 'NO',
    parent_session_id: 'NO',
    expires_at: 'NO',
  },
} satisfies { [Table in keyof DatabaseSchema]: ColumnNullability<Selectable<DatabaseSchema[Table]>> };

const SCHEMA_INDEXES = {
  audit_events_occurred_at: 'CREATE INDEX audit_events_occurred_at ON public.audit_events USING btree (occurred_at)',
  audit_events_pkey: 'CREATE UNIQUE INDEX audit_events_pkey ON public.audit_events USING btree (id)',
  audit_events_user_id_occurred_at:
    'CREATE INDEX audit_events_user_id_occurred_at ON public.audit_events USING btree (user_id, occurred_at)',
  projects_deleted_at:
    'CREATE INDEX projects_deleted_at ON public.projects USING btree (deleted_at) WHERE (deleted_at IS NOT NULL)',
  projects_pkey: 'CREATE UNIQUE INDEX projects_pkey ON public.projects USING btree (id)',
  projects_user_id_id: 'CREATE UNIQUE INDEX projects_user_id_id ON public.projects USING btree (user_id, id)',
  projects_user_id_position: 'CREATE INDEX projects_user_id_position ON public.projects USING btree (user_id, "position")',
  projects_user_id_sync_seq: 'CREATE INDEX projects_user_id_sync_seq ON public.projects USING btree (user_id, sync_seq)',
  refresh_tokens_parent_session_id:
    'CREATE INDEX refresh_tokens_parent_session_id ON public.refresh_tokens USING btree (parent_session_id) WHERE (parent_session_id IS NOT NULL)',
  refresh_tokens_session_id: 'CREATE INDEX refresh_tokens_session_id ON public.refresh_tokens USING btree (session_id)',
  sessions_expires_at: 'CREATE INDEX sessions_expires_at ON public.refresh_tokens USING btree (expires_at)',
  sessions_pkey: 'CREATE UNIQUE INDEX sessions_pkey ON public.refresh_tokens USING btree (token_hash)',
  sessions_user_id: 'CREATE INDEX sessions_user_id ON public.refresh_tokens USING btree (user_id)',
  sync_counters_pkey: 'CREATE UNIQUE INDEX sync_counters_pkey ON public.sync_counters USING btree (user_id)',
  tasks_deleted_at: 'CREATE INDEX tasks_deleted_at ON public.tasks USING btree (deleted_at) WHERE (deleted_at IS NOT NULL)',
  tasks_pkey: 'CREATE UNIQUE INDEX tasks_pkey ON public.tasks USING btree (id)',
  tasks_user_id_date_start_at: 'CREATE INDEX tasks_user_id_date_start_at ON public.tasks USING btree (user_id, date, start_at)',
  tasks_user_id_date_start_at_unfinished:
    "CREATE INDEX tasks_user_id_date_start_at_unfinished ON public.tasks USING btree (user_id, date, start_at) WHERE ((deleted_at IS NULL) AND (status <> 'done'::text))",
  tasks_user_id_position: 'CREATE INDEX tasks_user_id_position ON public.tasks USING btree (user_id, "position")',
  tasks_user_id_project_id_status_deleted_at:
    'CREATE INDEX tasks_user_id_project_id_status_deleted_at ON public.tasks USING btree (user_id, project_id, status, deleted_at)',
  tasks_user_id_sync_seq: 'CREATE INDEX tasks_user_id_sync_seq ON public.tasks USING btree (user_id, sync_seq)',
  users_email_key: 'CREATE UNIQUE INDEX users_email_key ON public.users USING btree (email)',
  users_pkey: 'CREATE UNIQUE INDEX users_pkey ON public.users USING btree (id)',
  web_tickets_expires_at: 'CREATE INDEX web_tickets_expires_at ON public.web_tickets USING btree (expires_at)',
  web_tickets_pkey: 'CREATE UNIQUE INDEX web_tickets_pkey ON public.web_tickets USING btree (ticket_hash)',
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
  tasks_start_at_format: "CHECK ((start_at ~ '^[0-2][0-9]:[0-5][0-9]$'::text))",
  tasks_status_valid: oneOf('status', TASK_STATUSES),
  tasks_title_not_empty: 'CHECK ((length(title) > 0))',
  tasks_user_id_fkey: 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE',
  tasks_user_id_project_id_fkey:
    'FOREIGN KEY (user_id, project_id) REFERENCES projects(user_id, id) ON DELETE SET NULL (project_id)',
  users_email_lowercase: 'CHECK ((email = lower(email)))',
};

describe('마이그레이션을 끝까지 적용한 스키마', () => {
  it('테이블·컬럼·NULL 허용 여부는 DatabaseSchema 타입과 같다', async () => {
    const db = await ownerDatabase();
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
    const db = await ownerDatabase();
    const { rows } = await sql<{ indexname: string; indexdef: string }>`
      select indexname, indexdef from pg_indexes
      where schemaname = current_schema()
        and tablename not in (${DEFAULT_MIGRATION_TABLE}, ${DEFAULT_MIGRATION_LOCK_TABLE})
    `.execute(db);
    expect(Object.fromEntries(rows.map((row) => [row.indexname, row.indexdef]))).toEqual(SCHEMA_INDEXES);
  });

  it('CHECK·외래 키 제약은 정의까지 목록과 같고, 값 목록 CHECK는 @tooday/shared의 허용값과 같다', async () => {
    const db = await ownerDatabase();
    const { rows } = await sql<{ conname: string; definition: string }>`
      select conname, pg_get_constraintdef(oid) as definition from pg_constraint
      where connamespace = current_schema()::regnamespace and contype in ('c', 'f')
    `.execute(db);
    expect(Object.fromEntries(rows.map((row) => [row.conname, row.definition]))).toEqual(SCHEMA_CONSTRAINTS);
  });
});

const APP_PRIVILEGES = {
  users: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
  refresh_tokens: ['DELETE', 'INSERT', 'SELECT', 'TRUNCATE', 'UPDATE'],
  projects: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
  tasks: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
  sync_counters: ['INSERT', 'SELECT', 'UPDATE'],
  audit_events: ['INSERT'],
  web_tickets: ['DELETE', 'INSERT', 'SELECT'],
  [DEFAULT_MIGRATION_TABLE]: ['SELECT'],
  [DEFAULT_MIGRATION_LOCK_TABLE]: [],
} satisfies Record<
  keyof DatabaseSchema | typeof DEFAULT_MIGRATION_TABLE | typeof DEFAULT_MIGRATION_LOCK_TABLE,
  readonly string[]
>;

const DATABASE_AND_SCHEMA_PRIVILEGES = {
  database: ['PUBLIC CONNECT', 'PUBLIC TEMPORARY'],
  'schema public': ['PUBLIC USAGE', 'USAGE'],
};

const OWNER = pg.escapeIdentifier(decodeURIComponent(new URL(pgTestUrl).username));

const STATEMENTS_BEYOND_APP_ROLE = [
  'select * from audit_events',
  "update audit_events set event = 'planted'",
  'delete from audit_events',
  'truncate audit_events',
  'drop table audit_events',
  'alter table audit_events disable trigger all',
  'truncate users cascade',
  'delete from kysely_migration',
  'create table planted (id int)',
  'create schema planted',
  'create role planted',
  `set role ${OWNER}`,
  'set role tooday_audit_retention',
  'alter function prune_audit_events(integer) reset all',
  'drop function prune_audit_events(integer)',
];

describe('앱 역할 tooday_app', () => {
  it('public 스키마의 모든 관계에서 역할과 PUBLIC이 받은 권한은 열 단위와 grant option까지 목록과 같다', async () => {
    const db = await ownerDatabase();
    const { rows } = await sql<{ relation: string; privileges: string[] }>`
      select c.relname as relation, array(
        select concat_ws(' ', privilege_type, column_name, case when is_grantable then 'with grant option' end)
        from (
          select null as column_name, acl.* from aclexplode(c.relacl) acl
          union all
          select a.attname, acl.* from pg_attribute a cross join aclexplode(a.attacl) acl where a.attrelid = c.oid
        ) granted
        where grantee in (0, 'tooday_app'::regrole)
        order by 1
      ) as privileges
      from pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind not in ('i', 'I', 'c', 't')
    `.execute(db);
    expect(Object.fromEntries(rows.map((row) => [row.relation, row.privileges]))).toEqual(APP_PRIVILEGES);
  });

  it('DB와 모든 사용자 스키마에서 역할과 PUBLIC이 받은 권한은 grant option까지 목록과 같고, 다른 스키마는 없다', async () => {
    const db = await ownerDatabase();
    const { rows } = await sql<{ object: string; privileges: string[] }>`
      select object, array(
        select concat_ws(
          ' ', case grantee when 0 then 'PUBLIC' end, privilege_type, case when is_grantable then 'with grant option' end
        )
        from aclexplode(acl) where grantee in (0, 'tooday_app'::regrole)
        order by 1
      ) as privileges
      from (
        select 'database' as object, coalesce(datacl, acldefault('d', datdba)) as acl
        from pg_database where datname = current_database()
        union all
        select 'schema ' || nspname, nspacl from pg_namespace
        where nspname !~ '^pg_' and nspname <> 'information_schema'
      ) objects
    `.execute(db);
    expect(Object.fromEntries(rows.map((row) => [row.object, row.privileges]))).toEqual(DATABASE_AND_SCHEMA_PRIVILEGES);
  });

  it('권한을 받은 대상은 public 스키마와 그 표뿐이고, 소유한 것은 없다', async () => {
    const db = await ownerDatabase();
    const { rows } = await sql<{ object: string; deptype: string }>`
      select pg_describe_object(classid, objid, objsubid) as object, deptype from pg_shdepend
      where refclassid = 'pg_authid'::regclass and refobjid = 'tooday_app'::regrole
        and dbid in (0, (select oid from pg_database where datname = current_database()))
    `.execute(db);
    const tables = Object.entries(APP_PRIVILEGES).flatMap(([table, privileges]) => (privileges.length > 0 ? [table] : []));
    const objects = ['schema public', 'function prune_audit_events(integer)', ...tables.map((table) => `table ${table}`)];
    expect(Object.fromEntries(rows.map((row) => [row.object, row.deptype]))).toEqual(
      Object.fromEntries(objects.map((object) => [object, 'a'])),
    );
  });

  it('public 스키마의 함수는 소유자, 실행할 수 있는 역할, 정의까지 목록과 같다', async () => {
    const db = await ownerDatabase();
    const { rows } = await sql`
      select proowner::regrole::text as owner,
        array(select concat_ws(' ', case grantee when 0 then 'PUBLIC' else grantee::regrole::text end, privilege_type,
          case when is_grantable then 'with grant option' end)
          from aclexplode(coalesce(proacl, acldefault('f', proowner))) order by 1) as privileges,
        regexp_replace(pg_get_functiondef(oid), '\\s+', ' ', 'g') as definition
      from pg_proc where pronamespace = 'public'::regnamespace
    `.execute(db);
    expect(rows).toEqual([
      {
        owner: 'tooday_audit_retention',
        privileges: ['tooday_app EXECUTE', 'tooday_audit_retention EXECUTE'],
        definition:
          'CREATE OR REPLACE FUNCTION public.prune_audit_events(batch_size integer) RETURNS integer LANGUAGE sql SECURITY DEFINER ' +
          "SET search_path TO 'pg_catalog', 'pg_temp' SET \"TimeZone\" TO 'UTC' BEGIN ATOMIC WITH removed AS ( DELETE FROM audit_events " +
          'WHERE (audit_events.id = ANY (ARRAY( SELECT audit_events_1.id FROM audit_events audit_events_1 ' +
          "WHERE (audit_events_1.occurred_at < (now() - '1 year'::interval)) ORDER BY audit_events_1.occurred_at " +
          'LIMIT prune_audit_events.batch_size))) RETURNING audit_events.id ) ' +
          'SELECT (count(*))::integer AS count FROM removed; END ',
      },
    ]);
  });

  it('로그인할 수 없고, 특별한 속성도 속한 역할도 없다', async () => {
    const db = await ownerDatabase();
    const { rows } = await sql`
      select rolsuper, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolbypassrls,
        array(select roleid::regrole::text from pg_auth_members where member = r.oid) as member_of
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
      },
    ]);
  });

  for (const statement of STATEMENTS_BEYOND_APP_ROLE) {
    it(`이 역할로 붙은 연결에서 거부된다: ${statement}`, async () => {
      const db = await testDatabase();
      const attempt = db.transaction().execute(async (tx) => {
        await sql.raw(statement).execute(tx);
        throw new Error(`거부되지 않았다: ${statement}`);
      });
      expect(await rejectionOf(attempt)).toMatchObject({ code: '42501' });
    });
  }
});

describe('감사 기록을 지우는 역할 tooday_audit_retention', () => {
  it('로그인할 수 없고, 속성도 속한 역할도 없고, 쓸 수 있는 멤버도 없다', async () => {
    const db = await ownerDatabase();
    const { rows } = await sql`
      select rolsuper, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolbypassrls,
        array(select roleid::regrole::text from pg_auth_members where member = r.oid) as member_of,
        array(select member::regrole::text from pg_auth_members where roleid = r.oid and (set_option or inherit_option)) as members
      from pg_roles r where rolname = 'tooday_audit_retention'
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
        members: [],
      },
    ]);
  });

  it('가진 것은 감사 표의 SELECT와 DELETE, 지우는 함수뿐이다', async () => {
    const db = await ownerDatabase();
    const { rows } = await sql<{ object: string; deptype: string }>`
      select pg_describe_object(classid, objid, objsubid) as object, deptype from pg_shdepend
      where refclassid = 'pg_authid'::regclass and refobjid = 'tooday_audit_retention'::regrole
        and dbid in (0, (select oid from pg_database where datname = current_database()))
    `.execute(db);
    expect(Object.fromEntries(rows.map((row) => [row.object, row.deptype]))).toEqual({
      'table audit_events': 'a',
      'function prune_audit_events(integer)': 'o',
    });
    const { rows: privileges } = await sql`
      select privilege_type, is_grantable from pg_class c, aclexplode(c.relacl)
      where c.oid = 'audit_events'::regclass and grantee = 'tooday_audit_retention'::regrole order by 1
    `.execute(db);
    expect(privileges).toEqual([
      { privilege_type: 'DELETE', is_grantable: false },
      { privilege_type: 'SELECT', is_grantable: false },
    ]);
  });
});
