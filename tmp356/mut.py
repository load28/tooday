import sys;sys.path.insert(0,'tmp356')
from lib import *
A='apps/bff/'+D;P='apps/bff/src/platform/db/sync.ts'
M=[
('sql-page-not-distinct',A+'sql/sync-reader.ts',"      .distinct()\n",""),
('sql-overdue-count-limited',A+'sql/tasks.ts',"count: Number(rows[0]?.count ?? 0)","count: rows.length"),
('sql-create-ignores-user-lock',A+'sql/create-row.ts',"if (existing) {","if (existing && existing.deleted_at === null) {"),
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
