import subprocess, sys, re
S='apps/web/src/entities/task/synced-rows.ts'; C='apps/web/src/entities/task/server-cache.ts'
INF='Number.POSITIVE_INFINITY'
M=[
 ('같은 stamp도 반영',S,'stamp > (','stamp >= ('),
 ('기억이 없으면 0부터',S,'?? -1)','?? 0)'),
 ('삭제를 기억하지 않기',S,'for (const { id, stamp } of newer) stamps.set(id, stamp);',''),
 ('옛 삭제도 지우기',S,'refs.filter(isNewer)','[...refs]'),
 ('받은 행의 stamp를 기억하지 않기',S,'    stamps.set(row.id, stamp);\n',''),
 ('잊을 때 stamp를 남기기',S,'for (const id of held) stamps.delete(id);',''),
 ('지운 행의 기억도 잊기',S,'for (const id of held) stamps','for (const id of ids) stamps'),
 ('떼어 낼 때 stamp 남기기',S,'      stamps.clear();\n',''),
 ('떼어 낼 때 있던 행 남기기',S,'      present.clear();\n',''),
 ('떼어 낼 때 sink 남기기',S,'      sink = undefined;\n',''),
 ('떼어 낸 뒤 apply가 기억하기',S,'async apply(rows: readonly Stamped<T>[]): Promise<void> {\n      if (!sink) return;','async apply(rows: readonly Stamped<T>[]): Promise<void> {'),
 ('떼어 낸 뒤 remove가 기억하기',S,'async remove(refs: readonly StampedId[]): Promise<void> {\n      if (!sink) return;','async remove(refs: readonly StampedId[]): Promise<void> {'),
 ('언제나 insert',S,"present.has(row.id) ? 'update' : 'insert'","'insert'"),
 ('행마다 따로 commit',S,'    sink.begin();\n    for (const write of writes) sink.write(write);\n    return sink.commit();','    let last: ReturnType<typeof sink.commit> | undefined;\n    for (const write of writes) {\n      sink.begin();\n      sink.write(write);\n      last = sink.commit();\n    }\n    return last;'),
 ('시드를 넣지 않기',S,'commit(seed.map(put));','void seed;'),
 ('apply가 반영을 기다리지 않기',S,'await commit(rows','void commit(rows'),
 ('remove가 반영을 기다리지 않기',S,'await commit(takeOut(newer','void commit(takeOut(newer'),
 ('forget이 반영을 기다리지 않기',S,'await commit(takeOut(held','void commit(takeOut(held'),
 ('빈 변경도 commit',S,'!sink || writes.length === 0','!sink'),
 ('범위 밖 새 업무도 넣기',C,'!change.deleted && (taskRows.has(change.id) || wanted(change))','!change.deleted'),
 ('받아 둔 업무의 변경을 버리기',C,'(taskRows.has(change.id) || wanted(change))','wanted(change)'),
 ('프로젝트 삭제의 stamp 버리기',C,'({ id, syncSeq }) => ({ id, stamp: syncSeq })','({ id }) => ({ id, stamp: 0 })'),
 ('프로젝트 변경의 stamp 버리기',C,'.map(({ syncSeq, deleted: _deleted, ...project }) => ({ row: project, stamp: syncSeq }))','.map(({ syncSeq: _seq, deleted: _deleted, ...project }) => ({ row: project, stamp: 0 }))'),
 ('스냅샷 프로젝트의 stamp 버리기',C,'stamp: snapshot.cursor','stamp: 0'),
 ('시드 프로젝트의 stamp 버리기',C,'stamp: cursor ?? 0','stamp: 0'),
 ('생성한 프로젝트의 stamp 버리기',C,'projectRows.apply([{ row: project, stamp: syncSeq }])','projectRows.apply([{ row: project, stamp: 0 }])'),
 ('시드 업무의 stamp 버리기',C,'taskSeed?.map(byVersion)','taskSeed?.map((row) => ({ row, stamp: 0 }))'),
 ('지운 업무를 범위 해제로 다루기',C,'await taskRows.remove([{ id, stamp: '+INF+' }]);','await taskRows.forget([id]);'),
 ('스냅샷의 업무를 빠뜨리기',C,'    await taskRows.apply(snapshot.tasks.map(byVersion));\n',''),
 ('스냅샷의 프로젝트를 빠뜨리기',C,'    await projectRows.apply(snapshot.projects.map((project) => ({ row: project, stamp: snapshot.cursor })));\n',''),
 ('끝난 프로젝트 원본에 늦은 스냅샷 받기',C,'if (!active) return;',''),
 ('끝난 프로젝트 원본에 늦은 실패 알리기',C,'if (active) params.fail(error);','params.fail(error);'),
 ('끝난 범위에 늦은 업무 스냅샷 받기',C,'if (scopes.get(scopeKey(entry.scope)) !== entry) return;\n      await','await'),
 ('다시 맞출 때 없는 업무 안 빼기',C,'    await taskRows.forget(staleTasks.map((row) => row.id));\n',''),
 ('다시 맞출 때 없는 프로젝트 안 빼기',C,'    await projectRows.forget(projectRows.ids().filter((id) => !liveProjects.has(id)));\n',''),
 ('다시 맞출 때 업무를 삭제로 기억',C,'await taskRows.forget(staleTasks.map((row) => row.id));','await taskRows.remove(staleTasks.map((row) => ({ id: row.id, stamp: '+INF+' })));'),
 ('다시 맞출 때 프로젝트를 삭제로 기억',C,'await projectRows.forget(projectRows.ids().filter((id) => !liveProjects.has(id)));','await projectRows.remove(projectRows.ids().filter((id) => !liveProjects.has(id)).map((id) => ({ id, stamp: '+INF+' })));'),
 ('정리할 때 업무를 삭제로 기억',C,'void taskRows.forget(unused.map((task) => task.id)).catch(() => {});','void taskRows.remove(unused.map((task) => ({ id: task.id, stamp: '+INF+' }))).catch(() => {});'),
 ('액션 중에도 정리',C,'if (pendingActions > 0) return;',''),
 ('업무 원본이 끝나도 떼지 않기',C,'              taskRows.detach();\n',''),
 ('프로젝트 원본이 끝나도 떼지 않기',C,'            projectRows.detach();\n',''),
 ('델타 업무의 stamp를 syncSeq로',C,'.map(({ syncSeq: _seq, deleted: _deleted, ...task }) => byVersion(task))','.map(({ syncSeq, deleted: _deleted, ...task }) => ({ row: task, stamp: syncSeq }))'),
 ('스냅샷 업무의 stamp를 커서로',C,'snapshot.tasks.map(byVersion)','snapshot.tasks.map((row) => ({ row, stamp: snapshot.cursor }))'),
 ('시드 업무의 stamp를 커서로',C,'taskSeed?.map(byVersion)','taskSeed?.map((row) => ({ row, stamp: cursor ?? 0 }))'),
 ('업무 시드를 다시 쓰기',C,'          taskSeed = undefined;\n',''),
 ('프로젝트 시드를 다시 쓰기',C,'            projectSeed = undefined;\n',''),
 ('지운 행도 있다고 답하기',S,'has: (id: string): boolean => present.has(id)','has: (id: string): boolean => stamps.has(id)'),
]
shard,of=int(sys.argv[1]),int(sys.argv[2])
if shard==0: print('TOTAL',len(M))
for i,(n,f,a,b) in enumerate(M):
    if i%of!=shard: continue
    s=open(f).read()
    if s.count(a)<1: print(f'RESULT MISS [{n}]'); continue
    open(f,'w').write(s.replace(a,b,1))
    r=subprocess.run('cd apps/web && bun run test src/entities/task',shell=True,capture_output=True,text=True)
    o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    open(f,'w').write(s)
    fails=list(dict.fromkeys(re.findall(r'FAIL\s+src/entities/task/(.{0,170})',o)))
    summ=re.findall(r'Tests .*',o)
    print(f'RESULT {"caught" if r.returncode else "SURVIVED"} [{n}] {summ} {fails[:4]}',flush=True)
