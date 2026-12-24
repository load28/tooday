import os, subprocess, sys
V, K, N = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
M='apps/bff/src/modules/task/'
T,P,Y,B,X,R=M+'adapters/sql/tasks.ts',M+'adapters/sql/projects.ts',M+'adapters/sql/sync-reader.ts',M+'adapters/sql/tombstones.ts',M+'adapters/memory.ts',M+'router.ts'
S='apps/bff/src/platform/db/sync.ts'
UW="      .where('user_id', '=', userId)\n"
NX="  const rows = [...(await seqsAfter('tasks')), ...(await seqsAfter('projects'))];"
def nx(t): return (Y,"      .distinct()\n"+UW, "      .distinct()\n      .$if(table !== '%s', (q) => q.where('user_id', '=', userId))\n"%t)
MM=[
('mem 업무만 페이지로 안 자름',(X,'tasks: tasks.filter(inPage)','tasks')),
('mem 프로젝트만 페이지로 안 자름',(X,'projects: projects.filter(inPage)','projects')),
('mem 쪽 끝을 업무로만 정함',(X,'[...tasks, ...projects].map((change)','[...tasks].map((change)')),
('mem 쪽 끝을 프로젝트로만 정함',(X,'[...tasks, ...projects].map((change)','[...projects].map((change)')),
('mem 쪽 시작이 커서',(X,'const pageStart = Math.max(cursor, prunedSeq);','const pageStart = cursor;')),
('mem 나뉜 쪽의 커서가 현재 seq',(X,'cursor: upTo, hasMore','cursor: current, hasMore')),
('mem hasMore 늘 거짓',(X,'hasMore: pageEnd !== undefined','hasMore: false')),
('mem 업무 델타 정렬 없음',(X,"      .sort(bySyncSeq)\n      .map((record) => ({ ...toTask","      .map((record) => ({ ...toTask")),
('mem 프로젝트 델타 정렬 없음',(X,"      .sort(bySyncSeq)\n      .map((record) => ({ ...toProject","      .map((record) => ({ ...toProject")),
('mem 업무 deleted 늘 거짓',(X,"...toTask(record), syncSeq: record.syncSeq, deleted: record.deleted","...toTask(record), syncSeq: record.syncSeq, deleted: false")),
('mem 프로젝트 deleted 늘 거짓',(X,"...toProject(record), syncSeq: record.syncSeq, deleted: record.deleted","...toProject(record), syncSeq: record.syncSeq, deleted: false")),
('mem 프로젝트 델타를 안 줌',(X,"projects: projects.filter(inPage), cursor","projects: [], cursor")),
('mem 만료를 안 봄',(X,"if (isSyncCursorExpired(cursor, prunedSeq))","if (false)")),
('격리 mem listByProject',(X,"record.userId === userId && !record.deleted && record.projectId === projectId","!record.deleted && record.projectId === projectId")),
('격리 mem counts',(X,"record.userId !== userId || record.deleted || record.projectId","record.deleted || record.projectId")),
('격리 mem overdue',(X,"record.userId === userId && !record.deleted && record.date < before","!record.deleted && record.date < before")),
('격리 mem findLive',(X,"return record && record.userId === userId && !record.deleted","return record && !record.deleted")),
('격리 mem remove',(X,"if (record?.userId !== userId) throw","if (!record) throw")),
('격리 mem 정리가 남의 seq를 올림',(X,"this.pruned.set(userId, Math.max(this.pruned.get(userId) ?? 0, seq));","for (const id of this.seqs.keys()) this.pruned.set(id, Math.max(this.pruned.get(id) ?? 0, seq));")),
('sql 쪽 끝을 업무로만 정함',(Y,NX,"  const rows = await seqsAfter('tasks');")),
('sql 쪽 끝을 프로젝트로만 정함',(Y,NX,"  const rows = await seqsAfter('projects');")),
('sql 쪽 시작이 커서',(Y,"cursor: pageStart, count","cursor, count")),
('sql count가 limit',(Y,"count: limit + 1","count: limit")),
('sql hasMore 늘 거짓',(Y,'hasMore: pageEnd !== undefined','hasMore: false')),
('sql 창이 pageStart부터',(Y,"const window = { userId, cursor, upTo","const window = { userId, cursor: pageStart, upTo")),
('sql 나뉜 쪽의 커서가 현재 seq',(Y,"cursor: window.upTo, hasMore","cursor: await currentSyncSeq(trx, userId), hasMore")),
('sql 만료를 안 봄',(Y,"if (isSyncCursorExpired(cursor, prunedSeq))","if (false)")),
('sql 프로젝트 델타가 지운 것을 뺌',(P,"      .where('sync_seq', '<=', upTo)\n","      .where('sync_seq', '<=', upTo)\n      .where('deleted_at', 'is', null)\n")),
('격리 sql 쪽 끝: 업무만',nx('tasks')),
('격리 sql 쪽 끝: 프로젝트만',nx('projects')),
('격리 sql counts',(T,UW+"      .where('deleted_at', 'is', null)\n      .where('project_id', 'is not', null)","      .where('deleted_at', 'is', null)\n      .where('project_id', 'is not', null)")),
('격리 sql overdue',(T,UW+"      .where('deleted_at', 'is', null)\n      .where('date', '<', before)","      .where('deleted_at', 'is', null)\n      .where('date', '<', before)")),
('격리 sql update',(T,"        .where('user_id', '=', userId)\n        .where('id', '=', id)\n        .where('deleted_at', 'is', null)\n        .returning","        .where('id', '=', id)\n        .where('deleted_at', 'is', null)\n        .returning")),
('격리 sql remove 확인',(T,"        .select('deleted_at')\n        .where('user_id', '=', userId)\n","        .select('deleted_at')\n")),
('격리 sql 프로젝트 findById',(P,UW+"      .where('id', '=', id)","      .where('id', '=', id)")),
('격리 sql 정리가 모두의 seq를 올림',(B,"          where u.id = m.user_id\n","")),
('격리 sql 남의 정리 seq까지',(S,".select('sync_pruned_seq').where('id', '=', userId)",".select((eb) => eb.fn.max('sync_pruned_seq').as('sync_pruned_seq'))")),
('인사이트가 하루 먼저 끝남',(R,"from: previous.from, to: current.to","from: previous.from, to: previous.to")),
]
def test():
    r=subprocess.run('timeout -k 5 150 bun test src/modules/task src/app.test.ts',cwd='apps/bff',shell=True,capture_output=True,text=True,env={**os.environ,'NO_COLOR':'1'})
    o=(r.stdout+r.stderr).splitlines()
    return r.returncode,sorted({l.strip()[7:150] for l in o if '(fail)' in l}),[l.strip() for l in o if l.strip().endswith((' pass',' fail'))]
if K==0: print(f'## [{V}] 기준',test(),flush=True)
for i,(n,(f,a,b)) in enumerate(MM):
    if i%N!=K: continue
    s=open(f).read()
    if s.count(a)!=1: print(f'## [{V}] 못 찾음({s.count(a)}): {n}',flush=True); continue
    open(f,'w').write(s.replace(a,b)); c,bad,_=test(); open(f,'w').write(s)
    print(f"## [{V}] {'잡음' if c else '살아남음'}: {n} | {len(bad)} | {' // '.join(x.split(' > ',1)[-1] for x in bad[:4])}",flush=True)
