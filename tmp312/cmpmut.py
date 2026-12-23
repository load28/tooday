import sys
S='apps/bff/src/modules/task/adapters/sql/'
V={'w1':(S+'create-row.ts','    const existing = id','    await issueSeq();\n    const existing = id'),
'w2':(S+'create-row.ts','orderKeyAfter(last)','orderKeyAfter(null)'),
'w3':(S+'tombstones.ts','order by p.deleted_at','order by p.id'),
'w4':(S+'sync-reader.ts','count: limit + 1','count: limit'),
'w5':(S+'projects.ts',"color: row.color }, syncSeq: row.sync_seq","color: row.color }, syncSeq: row.sync_seq + 1"),
'w6':(S+'tasks.ts',"          .onConflict((conflict) => conflict.column('id').doNothing())\n",'')}
f,a,b=V[sys.argv[1]];s=open(f).read();assert s.count(a)==1,(f,a);open(f,'w').write(s.replace(a,b))
