import sys;sys.path.insert(0,'tmp356')
from lib import *
A='apps/bff/'+D;P='apps/bff/src/platform/db/sync.ts'
M=[
('replay-any-owner','apps/bff/src/modules/task/create-replay.ts',"created.userId !== userId || created.deleted","created.deleted"),
('replay-deleted','apps/bff/src/modules/task/create-replay.ts',"created.userId !== userId || created.deleted","created.userId !== userId"),
('sql-quota-off-by-one',A+'sql/create-row.ts',"Number(count) >= quota","Number(count) > quota"),
('sql-last-position-any-user',A+'sql/create-row.ts',"    .select('position')\n    .where('user_id', '=', userId)\n","    .select('position')\n"),
('sql-conflict-not-found',A+'sql/create-row.ts',"if (!inserted) throw new DomainError(notFound);","if (!inserted) throw new Error('x');"),
('sql-range-exclusive',A+'sql/tasks.ts',".where('date', '<=', to)",".where('date', '<', to)"),
('sql-overdue-no-id-order',A+'sql/tasks.ts',"      .orderBy('id')\n      .limit(limit)","      .orderBy('id', 'desc')\n      .limit(limit)"),
('sql-remove-again',A+'sql/tasks.ts',"      if (owned.deleted_at !== null) return;\n",""),
('sql-update-deleted',A+'sql/tasks.ts',"        .where('id', '=', id)\n        .where('deleted_at', 'is', null)\n        .returning(TASK_COLUMNS)","        .where('id', '=', id)\n        .returning(TASK_COLUMNS)"),
('sql-changes-any-user',A+'sql/tasks.ts',"      .select(TASK_CHANGE_COLUMNS)\n      .where('user_id', '=', userId)\n","      .select(TASK_CHANGE_COLUMNS)\n"),
('sql-projects-by-id',A+'sql/projects.ts',"      .orderBy('position')\n",""),
('page-end-counts-rows',P,"[...new Set(seqs)]","[...seqs]"),
('cursor-never-expires',P,"cursor > 0 && cursor < prunedSeq","cursor < 0"),
('memory-quota-off-by-one',A+'memory/create-row.ts',".length >= quota",".length > quota"),
('memory-first-position',A+'memory/create-row.ts',"position > last","position < last"),
('memory-any-project',A+'memory/tasks.ts',"?.userId !== userId) {\n    throw new Error","?.userId === '') {\n    throw new Error"),
('memory-counts-todo',A+'memory/tasks.ts',"if (status === 'done') entry.done += 1;","entry.done += 1;"),
('memory-changes-any-user',A+'memory/database.ts',"row.userId === userId && row.syncSeq > cursor","row.syncSeq > cursor"),
('memory-page-from-cursor',A+'memory/sync-reader.ts',"Math.max(cursor, prunedSeq)","cursor"),
]
for n,f,a,b in M: assert open(f).read().count(a)==1,(n,open(f).read().count(a))
if len(sys.argv)>1: sys.exit(print('anchors ok'))
def cmp(n):
    o=run(OLD,'/tmp/mo.xml');w=run(NEW,'/tmp/mw.xml');same=o['al']==w['al'] and o['bad']==w['bad']
    print(n,sum(o['bad'].values()),sum(w['bad'].values()),'SAME' if same else ('DIFF',dict(o['bad']-w['bad']),dict(w['bad']-o['bad'])),flush=True)
cmp('none')
for n,f,a,b in M:
    s=open(f).read();open(f,'w').write(s.replace(a,b))
    try: cmp(n)
    finally: open(f,'w').write(s)
