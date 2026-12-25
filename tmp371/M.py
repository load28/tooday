M='apps/bff/src/platform/db/migrations.ts';Q='apps/bff/src/modules/task/adapters/sql/tasks.ts'
I='tasks_user_id_date_start_at_unfinished'
W="where deleted_at is null and status <> 'done'"
S="      .where('status', '!=', 'done')\n"
D='    await sql`drop index concurrently if exists '+I+'`.execute(db);\n'
MUTANTS=[
('control',M,W,W),
('down leaves the index',M,D+'  },\n};\n\n/** ','  },\n};\n\n/** '),
('up drops the leftover with a blocking drop',M,D+'    await sql`\n      create','    await sql`drop index if exists '+I+'`.execute(db);\n    await sql`\n      create'),
('columns user_id, start_at, date',M,'on tasks (user_id, date, start_at)\n      where','on tasks (user_id, start_at, date)\n      where'),
('index predicate is distinct from',M,W,"where deleted_at is null and status is distinct from 'done'"),
('index predicate in (todo, doing)',M,W,"where deleted_at is null and status in ('todo', 'doing')"),
('also drops the old date index',M,D+'    await sql`\n      create',D+'    await sql`drop index concurrently if exists tasks_user_id_date_start_at`.execute(db);\n    await sql`\n      create'),
('unique index',M,'create index concurrently '+I,'create unique index concurrently '+I),
('query compares lower(date)',Q,"      .where('date', '<', before)","      .where((eb) => eb(eb.fn<string>('lower', ['date']), '<', before))"),
('query status in (todo, doing), same meaning',Q,S,"      .where('status', 'in', ['todo', 'doing'])\n"),
('query status in (todo)',Q,S,"      .where('status', 'in', ['todo'])\n"),
('query reads status from having window (filter after)',Q,"      .where('deleted_at', 'is', null)\n      .where('date', '<', before)","      .where((eb) => eb(eb.fn.coalesce('deleted_at', eb.val(null)), 'is', null))\n      .where('date', '<', before)"),
]
