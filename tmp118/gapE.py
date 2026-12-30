F='apps/bff/src/platform/db/migrations.ts'; s=open(F).read()
a="  '0023_tasks_unfinished_index': migration0023TasksUnfinishedIndex,\n"; assert s.count(a)==1
s=s.replace(a,a+"  '0024_new': { outsideTransaction: true, async up(db) { await sql`create index new_index on tasks (title)`.execute(db); } },\n"); open(F,'w').write(s)
