import subprocess,sys,os
shard,of=map(int,sys.argv[1].split('/'))
W='apps/web/src/entities/task/'; A=W+'aggregates.ts'; S=W+'server-cache.ts'
JUDGE="      outdated ||= projects.some(isUnreportedProject) || tasks.some(isUnreportedTask);\n"
REC="      recordVersions(tasks);\n"
INV="    summaries.invalidate();\n    insights.invalidate();\n"
M=[
 ('다시 맞춘 뒤 무효화 안 함',[(S,"    aggregates.invalidate();\n","")]),
 ('무효화가 집계만',[(A,INV,"    summaries.invalidate();\n")]),
 ('무효화가 인사이트만',[(A,INV,"    insights.invalidate();\n")]),
 ('델타 버전을 적지 않음',[(A,REC,"")]),
 ('적은 뒤 판정',[(A,JUDGE+REC,REC+JUDGE)]),
 ('버전을 낮출 수 있음',[(A,"const unreported = changes.filter(isUnreportedTask);","const unreported = changes;")]),
 ('옛것 표시를 안 지움',[(A,"      outdated = false;\n","")]),
 ('여러 쪽 중 마지막만 본다',[(A,"outdated ||= projects","outdated = projects")]),
 ('업무 변경을 안 봄',[(A," || tasks.some(isUnreportedTask)","")]),
 ('프로젝트 변경을 안 봄',[(A,"projects.some(isUnreportedProject) || ","")]),
 ('프로젝트 seq를 안 적음',[(A,"      reportedProjectSeqs.set(id, syncSeq);\n","")]),
 ('액션 뒤 버전 안 적음',[(A,"      recordVersions([change]);\n","")]),
 ('액션 뒤 무효화 안 함',[(A,"      recordVersions([change]);\n      invalidate();","      recordVersions([change]);")]),
 ('프로젝트 만든 뒤 무효화 안 함',[(A,"      reportedProjectSeqs.set(id, syncSeq);\n      invalidate();","      reportedProjectSeqs.set(id, syncSeq);")]),
 ('실패한 이어받기 뒤 새로 고침 안 함',[(S,"readPages().finally(aggregates.refreshIfOutdated)","readPages().then(aggregates.refreshIfOutdated)")]),
 ('정리에서 집계를 빼먹음',[(A,"      summaries.clear();\n","")]),
 ('정리에서 인사이트를 빼먹음',[(A,"      insights.clear();\n","")]),
 ('이어받기 뒤 새로 고침을 아예 안 부름',[(S,"readPages().finally(aggregates.refreshIfOutdated)","readPages()")]),
 ('쪽마다 새로 고침',[(S,"    aggregates.noteDelta(delta);\n","    aggregates.noteDelta(delta);\n    aggregates.refreshIfOutdated();\n")]),
 ('다시 맞춘 뒤 refreshIfOutdated로 대신',[(S,"    aggregates.invalidate();\n","    aggregates.refreshIfOutdated();\n")]),
 ('델타를 아예 안 알림',[(S,"    aggregates.noteDelta(delta);\n","")]),
 ('델타에서 업무만 알림',[(S,"aggregates.noteDelta(delta)","aggregates.noteDelta({ tasks: delta.tasks, projects: [] })")]),
 ('델타에서 프로젝트만 알림',[(S,"aggregates.noteDelta(delta)","aggregates.noteDelta({ tasks: [], projects: delta.projects })")]),
 ('델타를 반영한 뒤에 알림',[(S,"    aggregates.noteDelta(delta);\n    await applyTaskChanges(delta.tasks);\n    await applyProjectChanges(delta.projects);\n","    await applyTaskChanges(delta.tasks);\n    await applyProjectChanges(delta.projects);\n    aggregates.noteDelta(delta);\n")]),
 ('델타를 업무 반영 뒤에 알림',[(S,"    aggregates.noteDelta(delta);\n    await applyTaskChanges(delta.tasks);\n    await applyProjectChanges(delta.projects);\n","    await applyTaskChanges(delta.tasks);\n    aggregates.noteDelta(delta);\n    await applyProjectChanges(delta.projects);\n")]),
 ('확정된 업무를 안 알림',[(S,"      aggregates.reportTask(task);\n","")]),
 ('지운 업무를 안 알림',[(S,"      aggregates.reportTask({ id, version: Number.POSITIVE_INFINITY });\n","")]),
 ('지운 업무를 낮은 버전으로 알림',[(S,"aggregates.reportTask({ id, version: Number.POSITIVE_INFINITY })","aggregates.reportTask({ id, version: 0 })")]),
 ('만든 프로젝트를 안 알림',[(S,"      aggregates.reportProject({ id: project.id, syncSeq });\n","")]),
 ('만든 프로젝트를 seq 없이 무효화만',[(S,"aggregates.reportProject({ id: project.id, syncSeq })","aggregates.invalidate()")]),
 ('SSR 집계를 안 넘김',[(S,"    initialSummaries: options.initial?.summaries,\n","")]),
 ('커서를 안 기다림',[(S,"untilCursor: () => projects.preload()","untilCursor: async () => {}")]),
 ('다른 중단 신호를 넘김',[(S,"    signal: abort.signal,\n    gcTime,\n    initialSummaries","    signal: new AbortController().signal,\n    gcTime,\n    initialSummaries")]),
 ('집계에만 다른 중단 신호',[(A,'untilCursor, signal, gcTime, initialSummaries','untilCursor, new AbortController().signal, gcTime, initialSummaries')]),
 ('인사이트에만 다른 중단 신호',[(A,'transport, signal, gcTime);\n  const','transport, new AbortController().signal, gcTime);\n  const')]),
 ('끝낼 때 집계를 안 비움',[(S,"      aggregates.clear();\n","")]),
 ('프로젝트의 >를 >=로',[(A,"syncSeq > (reportedProjectSeqs","syncSeq >= (reportedProjectSeqs")]),
 ('업무의 >를 >=로',[(A,"version > (reportedVersions","version >= (reportedVersions")]),
]
M=[
 ('집계를 원본보다 먼저 비움',[(S,"      await db.cleanup();\n      scopes.clear();\n      aggregates.clear();\n","      aggregates.clear();\n      await db.cleanup();\n      scopes.clear();\n")]),
 ('집계를 범위보다 먼저 비움',[(S,"      scopes.clear();\n      aggregates.clear();\n    },\n  };","      aggregates.clear();\n      scopes.clear();\n    },\n  };")]),
 ('집계 안에서 정리 순서 바꿈',[(A,"      summaries.clear();\n      insights.clear();\n","      insights.clear();\n      summaries.clear();\n")]),
]
def test(files): 
    p=subprocess.run('NO_COLOR=1 bun run test '+files,shell=True,cwd='apps/web',capture_output=True,text=True); return p.returncode,p.stdout+p.stderr
F='src/entities/task src/features/insights src/app/task-screens-offline.test.tsx src/app/create-replay.test.ts'
code,out=test(F); assert code==0,out[-3000:]
n=c=0
for i,(name,edits) in enumerate(M):
    if i%of!=shard: continue
    olds={p:open(p).read() for p,_,_ in edits}
    for p,a,b in edits:
        s=open(p).read(); assert s.count(a)==1,(name,s.count(a)); open(p,'w').write(s.replace(a,b))
    code,out=test(F)
    for p,s in olds.items(): open(p,'w').write(s)
    fails=sorted({l.strip()[5:].split(' > ',1)[-1] for l in out.splitlines() if l.startswith(' FAIL ')})
    n+=1; c+=code!=0
    print(('CAUGHT ' if code else 'SURVIVED ')+name,'|',len(fails),'|',' ## '.join(f[:110] for f in fails[:3]),flush=True)
print(f'RESULT 변이 {sys.argv[1]} {c}/{n}')
