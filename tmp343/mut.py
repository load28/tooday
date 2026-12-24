import subprocess,os,re
B='apps/bff/src/modules/task/adapters/memory/'
M=[
('position-other-user','create-row.ts',"owner === userId && (last","(last"),
('position-first','create-row.ts',"position > last)) last","position < last)) last"),
('quota>','create-row.ts',">= quota","> quota"),
('quota-before-replay-global','create-row.ts',"liveRowsOf(rows, userId).length","[...rows.values()].filter((r)=>r.deletedAt===null).length"),
('quota-count-deleted','create-row.ts',"liveRowsOf(rows, userId).length","[...rows.values()].filter((r)=>r.userId===userId).length"),
('replay-deleted-ok','create-row.ts',"deleted: existing.deletedAt !== null","deleted: false"),
('replay-other-user','create-row.ts',"userId: existing.userId","userId"),
('replay-reissue','create-row.ts',"    return existing;","    existing.syncSeq = db.issueSyncSeq(userId);\n    return existing;"),
('seq-before-quota','create-row.ts',"  if (liveRowsOf","  db.issueSyncSeq(userId);\n  if (liveRowsOf"),
('notfound-swap','create-row.ts',"projects: DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND","projects: DOMAIN_ERROR_CODES.TASK_NOT_FOUND"),
('seq-global','database.ts',"this.syncSeqs.get(userId) ?? 0","Math.max(0,...this.syncSeqs.values())"),
('pruned-nomax','database.ts',"Math.max(this.prunedSyncSeq(userId), seq)","seq"),
('live-nodeleted','database.ts',"filter((row) => row.userId === userId && row.deletedAt === null)","filter((row) => row.userId === userId)"),
('live-otheruser','database.ts',"filter((row) => row.userId === userId && row.deletedAt === null)","filter((row) => row.deletedAt === null)"),
('find-otheruser','database.ts',"row?.userId === userId && row.deletedAt","row?.deletedAt"),
('find-deleted','database.ts',"row?.userId === userId && row.deletedAt === null","row?.userId === userId"),
('changed-otheruser','database.ts',"row.userId === userId && row.syncSeq > cursor","row.syncSeq > cursor"),
('changed>=','database.ts',"row.syncSeq > cursor","row.syncSeq >= cursor"),
('changed<','database.ts',"row.syncSeq <= upTo","row.syncSeq < upTo"),
('changed-noend','database.ts'," && row.syncSeq <= upTo",""),
('changed-nosort','database.ts',".sort((a, b) => a.syncSeq - b.syncSeq)",".sort((a, b) => b.syncSeq - a.syncSeq)"),
('page-cursor','sync-reader.ts',"Math.max(cursor, prunedSeq)","cursor"),
('page-tasksonly','sync-reader.ts',"[...changedRowsIn(tasks, window), ...changedRowsIn(projects, window)]","changedRowsIn(tasks, window)"),
('page-projectsonly','sync-reader.ts',"[...changedRowsIn(tasks, window), ...changedRowsIn(projects, window)]","changedRowsIn(projects, window)"),
('hasmore','sync-reader.ts',"hasMore: pageEnd !== undefined","hasMore: false"),
('noexpire','sync-reader.ts',"if (isSyncCursorExpired(cursor, prunedSeq))","if (false)"),
('late-cursor-changes','sync-reader.ts',"    const current = this.db","    await null;\n    const current = this.db"),
('late-tasksin','sync-reader.ts',"    if (scope.kind === 'range') return","    await null;\n    if (scope.kind === 'range') return"),
('late-projects','sync-reader.ts',"    const [tasks, projects] = await Promise.all([taskRead, this.projects.listByUser(userId)]);","    const tasks = await taskRead;\n    const projects = await this.projects.listByUser(userId);"),
('cursor-after','sync-reader.ts',"    const cursor = this.db.currentSyncSeq(userId);\n    const [tasks, projects] = await Promise.all([taskRead, this.projects.listByUser(userId)]);","    const [tasks, projects] = await Promise.all([taskRead, this.projects.listByUser(userId)]);\n    const cursor = this.db.currentSyncSeq(userId);"),
('update-noversion','tasks.ts',"toTaskFields(patch), { version: row.version + 1,","toTaskFields(patch), {"),
('update-seqfirst','tasks.ts',"    const row = findLiveRow(this.db.tables.tasks, { userId, id });\n    if (!row)","    this.db.issueSyncSeq(userId);\n    const row = findLiveRow(this.db.tables.tasks, { userId, id });\n    if (!row)"),
('remove-again','tasks.ts',"    if (row.deletedAt !== null) return;\n",""),
('remove-other','tasks.ts',"if (row?.userId !== userId) throw","if (!row) throw"),
('remove-noversion','tasks.ts',"deletedAt: Date.now(), version: row.version + 1","deletedAt: Date.now()"),
('prune<=','tombstones.ts',"row.deletedAt < cutoff","row.deletedAt <= cutoff"),
('prune-order','tombstones.ts',"(a.deletedAt ?? 0) - (b.deletedAt ?? 0)","(b.deletedAt ?? 0) - (a.deletedAt ?? 0)"),
('prune-ref-ignore','tombstones.ts',"!referenced.has(project.id)","true"),
('prune-ref-deleted','tombstones.ts',"filter((task) => task.deletedAt === null)","filter(() => true)"),
('prune-noseq','tombstones.ts',"      this.db.raisePrunedSyncSeq(userId, syncSeq);\n",""),
('prune-limit-after-filter','tombstones.ts',"pickTombstones(projects, input).filter((project) => !referenced.has(project.id))","pickTombstones(projects, { ...input, limit: 1e9 }).filter((project) => !referenced.has(project.id)).slice(0, input.limit)"),
('project-order','projects.ts',".sort(byPosition)",""),
]
ORIG={f:open(B+f).read() for f in {m[1] for m in M}}
CMD=os.environ['CMD']
SHARD=int(os.environ['SHARD'])
for i,(n,f,a,b) in enumerate(M):
    if i%3!=SHARD: continue
    s=ORIG[f]
    assert s.count(a)>=1,(n,s.count(a))
    open(B+f,'w').write(s.replace(a,b,1))
    r=subprocess.run(CMD,shell=True,capture_output=True,text=True,cwd='apps/bff')
    print('RVMUT',n,'CAUGHT' if r.returncode else 'SURVIVED',flush=True)
    open(B+f,'w').write(s)
