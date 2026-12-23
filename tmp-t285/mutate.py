import os,subprocess,sys
os.environ['NO_COLOR']='1'; PART=int(sys.argv[1])
E='apps/web/src/entities/task/'; V=E+'server-cache.ts'; X=E+'context.tsx'; S='apps/web/src/features/insights/insights-screen.tsx'
LT='version < (reportedVersions.get(id) ?? 0)'; SEL='const reportedVersions = useSelector(useTaskServerQueries().reportedVersions);'
REC='    recordVersions(delta.tasks);\n'; JUDGE='    aggregatesOutdated ||= delta.projects'
M=[
 ('델타의 버전을 적지 않음(f422215)',V,REC,''),
 ('판정보다 먼저 적음',V,JUDGE,REC+JUDGE),
 ('버전이 낮아질 수 있음',V,'const unreported = changes.filter(isUnreported);','const unreported = changes;'),
 ('델타만 버전을 낮춤',V,REC,'    reportedVersions.set((versions) => new Map([...versions, ...delta.tasks.map((task) => [task.id, task.version] as const)]));\n'),
 ('저장의 답만 버전을 낮춤',V,'    recordVersions([change]);\n','    reportedVersions.set((versions) => new Map(versions).set(change.id, change.version));\n'),
 ('지워진 업무는 적지 않음',V,REC,'    recordVersions(delta.tasks.filter((change) => !change.deleted));\n'),
 ('첫 업무만 적음',V,REC,'    recordVersions(delta.tasks.slice(0, 1));\n'),
 ('스냅샷의 버전도 적음',V,'    await taskRows.apply(snapshot.tasks.map(byVersion));\n','    recordVersions(snapshot.tasks);\n    await taskRows.apply(snapshot.tasks.map(byVersion));\n'),
 ('저장이 버전을 적지 않음',V,'    recordVersions([change]);\n',''),
 ('저장이 집계를 무효화하지 않음',V,'    recordVersions([change]);\n    invalidateAggregates();\n','    recordVersions([change]);\n'),
 ('앞의 기록을 잊음',V,'const next = new Map(versions);','const next = new Map<string, number>();'),
 ('같은 Map을 고침',V,'const next = new Map(versions);','const next = versions as Map<string, number>;'),
 ('구독하지 않음',X,SEL,'const reportedVersions = useTaskServerQueries().reportedVersions.get();'),
 ('같은 버전도 옛것으로 봄',X,LT,LT.replace('<','<=',1)),
 ('버전이 다르면 옛것으로 봄',X,LT,LT.replace('<','!==',1)),
 ('옛 행을 화면이 안 잠금',S,'[...running, ...outdatedTaskIds]','[...running]'),
 ('실행 중인 행을 화면이 안 잠금',S,'[...running, ...outdatedTaskIds]','[...outdatedTaskIds]'),
 ('실패하면 집계를 무효화하지 않음',V,'readPages().finally(refreshOutdatedAggregates)','readPages().then(refreshOutdatedAggregates)'),
]
T='node_modules/.bin/vitest run src/features/insights src/entities/task/server-cache.test.ts src/entities/task/context.test.tsx'
def run():
    r=subprocess.run(T,shell=True,cwd='apps/web',capture_output=True,text=True)
    return r.returncode,[l.strip()[:70] for l in r.stdout.splitlines() if l.strip().startswith('×')],r.stdout+r.stderr
code,f,out=run(); print('BASE RESULT',code,f)
if code: print(out[-6000:])
c=0; M=M[PART::3]
for name,p,a,b in M:
    s=open(p).read(); assert s.count(a)==1,(name,s.count(a))
    open(p,'w').write(s.replace(a,b)); code,f,_=run(); open(p,'w').write(s); c+=bool(f)
    print('CAUGHT' if f else 'SURVIVED',code,name,'|',len(f),'|',' ## '.join(f[:5]),flush=True)
print(f'RESULT {c}/{len(M)}')
