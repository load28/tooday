M='apps/bff/src/modules/task/adapters/memory/tombstones.ts';Q='apps/bff/src/modules/task/adapters/sql/tombstones.ts'
def e(F,*rs):
    s=open(F).read()
    for a,b,n in rs:
        assert s.count(a)==n,(a,s.count(a)); s=s.replace(a,b)
    open(F,'w').write(s)
e(M,("(a.deletedAt ?? 0) - (b.deletedAt ?? 0)","a.userId.localeCompare(b.userId) || (a.deletedAt ?? 0) - (b.deletedAt ?? 0)",1),
 ("pickTombstones(projects, input)","pickTombstones(projects, { ...input, limit: input.limit - removedTasks })",1),
 ("this.db.raisePrunedSyncSeq(userId, syncSeq);","this.db.raisePrunedSyncSeq(userId, syncSeq + 1);",1))
s=open(Q).read(); s=s.replace("order by t.deleted_at","order by t.user_id, t.deleted_at").replace("order by p.deleted_at\n        limit ${limit}","order by p.user_id, p.deleted_at\n        limit ${limit - tasks}"); open(Q,'w').write(s)
