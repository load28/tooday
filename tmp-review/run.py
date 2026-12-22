import subprocess, re
S='apps/web/src/entities/task/synced-rows.ts'; C='apps/web/src/entities/task/server-cache.ts'
M=[
 ('있던 행을 적지 않기',S,'    present.add(row.id);\n',''),
 ('뺀 행을 있다고 남기기',S,'present.delete(id)','present.has(id)'),
 ('가진 행의 삭제만 기억',S,'for (const { id, stamp } of newer) stamps','for (const { id, stamp } of newer.filter(({ id }) => present.has(id))) stamps'),
 ('has가 기억으로 답하기',S,'present.has(id),\n    ids','stamps.has(id),\n    ids'),
 ('ids가 기억으로 답하기',S,'[...present]','[...stamps.keys()]'),
 ('붙일 때 sink를 시드 뒤에 바꾸기',S,'      sink = next;\n      commit(seed.map(put));','      commit(seed.map(put));\n      sink = next;'),
 ('업무 삭제의 stamp를 syncSeq로',C,'({ id, version }) => ({ id, stamp: version })','({ id, syncSeq }) => ({ id, stamp: syncSeq })'),
 ('업무 변경의 stamp를 syncSeq로',C,'.map(({ syncSeq: _seq, deleted: _deleted, ...task }) => byVersion(task))','.map(({ syncSeq, deleted: _deleted, ...task }) => ({ row: task, stamp: syncSeq }))'),
 ('스냅샷 업무의 stamp를 커서로',C,'snapshot.tasks.map(byVersion)','snapshot.tasks.map((row) => ({ row, stamp: snapshot.cursor }))'),
 ('시드 업무의 stamp를 커서로',C,'taskSeed?.map(byVersion)','taskSeed?.map((row) => ({ row, stamp: cursor ?? 0 }))'),
 ('업무 시드를 비우지 않기',C,'          taskSeed = undefined;\n',''),
 ('프로젝트 시드를 비우지 않기',C,'            projectSeed = undefined;\n',''),
 ('업무 원본이 끝나도 범위 남기기',C,'              scopes.clear();\n',''),
 ('준비된 뒤에 시드 넣기',C,"          taskRows.attach(params, taskSeed?.map(byVersion));\n          taskSeed = undefined;\n          sourceCount++;\n          params.markReady();","          sourceCount++;\n          params.markReady();\n          taskRows.attach(params, taskSeed?.map(byVersion));\n          taskSeed = undefined;"),
 ('다시 맞출 때 범위 밖 업무까지 빼기',C,'!liveTasks.has(row.id) && taskScopes.some((scope) => matchesScope(row, scope))','!liveTasks.has(row.id)'),
 ('정리할 때 모든 업무 빼기',C,'.filter((task) => !wanted(task))',''),
 ('액션이 둘일 때만 정리 미루기',C,'pendingActions > 0','pendingActions > 1'),
 ('지운 업무를 옛 삭제로',C,'taskRows.remove([{ id, stamp: Number.POSITIVE_INFINITY }])','taskRows.remove([{ id, stamp: 0 }])'),
 ('생성한 프로젝트를 언제나 넣기',C,'projectRows.apply([{ row: project, stamp: syncSeq }])','projectRows.apply([{ row: project, stamp: Number.POSITIVE_INFINITY }])'),
 ('다시 맞춘 프로젝트를 첫 스냅샷만 넣기',C,'for (const snapshot of snapshots) await applySnapshot(snapshot);','await applySnapshot(snapshots[0] as TaskRangeResponse);'),
 ('반영을 기다리지 않고 커서 옮기기',C,'await applyProjectChanges(delta.projects);','void applyProjectChanges(delta.projects);'),
]
print('TOTAL',len(M))
for n,f,a,b in M:
    s=open(f).read()
    if s.count(a)!=1: print(f'RESULT MISS{s.count(a)} [{n}]'); continue
    open(f,'w').write(s.replace(a,b,1))
    r=subprocess.run('cd apps/web && bun run test src/entities/task/server-cache src/entities/task/synced-rows',shell=True,capture_output=True,text=True)
    d=subprocess.run('cd apps/web && REVIEW_SEEDS=60 bun run test src/entities/task/review-differential -t "지금 서버"',shell=True,capture_output=True,text=True)
    open(f,'w').write(s)
    o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    fails=list(dict.fromkeys(re.findall(r'FAIL\s+src/entities/task/(.{0,150})',o)))
    print(f'RESULT {"caught" if r.returncode else "SURVIVED"} diff={"caught" if d.returncode else "survived"} [{n}] {re.findall(r"Tests .*",o)[:1]} {fails[:3]}',flush=True)
