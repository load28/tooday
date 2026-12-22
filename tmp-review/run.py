import subprocess, re
S='apps/web/src/entities/task/synced-rows.ts'; C='apps/web/src/entities/task/server-cache.ts'
M=[
 ('업무 변경의 stamp를 syncSeq로',C,'.map(({ syncSeq: _seq, deleted: _deleted, ...task }) => byVersion(task))','.map(({ syncSeq, deleted: _deleted, ...task }) => ({ row: task, stamp: syncSeq }))'),
 ('스냅샷 업무의 stamp를 커서로',C,'snapshot.tasks.map(byVersion)','snapshot.tasks.map((row) => ({ row, stamp: snapshot.cursor }))'),
 ('시드 업무의 stamp를 커서로',C,'taskSeed?.map(byVersion)','taskSeed?.map((row) => ({ row, stamp: cursor ?? 0 }))'),
 ('업무 시드를 비우지 않기',C,'          taskSeed = undefined;\n',''),
 ('프로젝트 시드를 비우지 않기',C,'            projectSeed = undefined;\n',''),
 ('생성한 프로젝트의 stamp 0',C,'projectRows.apply([{ row: project, stamp: syncSeq }])','projectRows.apply([{ row: project, stamp: 0 }])'),
 ('늦은 실패 알리기',C,'if (active) params.fail(error);','params.fail(error);'),
]
print('TOTAL',len(M))
for n,f,a,b in M:
    s=open(f).read()
    if s.count(a)!=1: print(f'RESULT MISS{s.count(a)} [{n}]'); continue
    open(f,'w').write(s.replace(a,b,1))
    r=subprocess.run('cd apps/web && bun run test src/entities/task/review-proposed',shell=True,capture_output=True,text=True)
    d=subprocess.run('cd apps/web && REVIEW_SEEDS=600 bun run test src/entities/task/review-differential -t "지금 서버"',shell=True,capture_output=True,text=True)
    open(f,'w').write(s)
    o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    fails=list(dict.fromkeys(re.findall(r'FAIL\s+src/entities/task/(.{0,150})',o)))
    print(f'RESULT {"caught" if r.returncode else "SURVIVED"} diff={"caught" if d.returncode else "survived"} [{n}] {re.findall(r"Tests .*",o)[:1]} {fails[:3]}',flush=True)
