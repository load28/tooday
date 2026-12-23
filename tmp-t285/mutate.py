import os,subprocess,sys
os.environ['NO_COLOR']='1'; PART=int(sys.argv[1])
E='apps/web/src/entities/task/'; V=E+'server-cache.ts'; X=E+'context.tsx'; S='apps/web/src/features/insights/insights-screen.tsx'
LT='version < (reportedVersions.get(id) ?? 0)'; SEL='const reportedVersions = useSelector(useTaskServerQueries().reportedVersions);'
M=[
 ('구독하지 않고 읽기만 함(시안과 같음)',X,SEL,'const reportedVersions = useTaskServerQueries().reportedVersions.get();'),
 ('같은 버전도 옛것으로 봄',X,LT,LT.replace('<','<=',1)),
 ('버전이 다르면 옛것으로 봄',X,LT,LT.replace('<','!==',1)),
 ('늘 옛것이 아님',X,LT,'false && '+LT),
 ('앞에 알린 버전을 잊음',V,'new Map(versions).set(id, version)','new Map().set(id, version)'),
 ('같은 Map을 고침',V,'new Map(versions).set(id, version)','(versions as Map<string, number>).set(id, version)'),
 ('옛 행을 화면이 안 잠금',S,'[...running, ...outdatedTaskIds]','[...running]'),
 ('실행 중인 행을 화면이 안 잠금',S,'[...running, ...outdatedTaskIds]','[...outdatedTaskIds]'),
 ('저장이 버전을 알리지 않음',V,'      const applied = taskRows.apply([byVersion(task)]);\n      report(task);','      const applied = taskRows.apply([byVersion(task)]);\n      invalidateAggregates();'),
]
T='node_modules/.bin/vitest run src/features/insights src/entities/task/server-cache.test.ts src/entities/task/context.test.tsx'
def run():
    r=subprocess.run(T,shell=True,cwd='apps/web',capture_output=True,text=True)
    return r.returncode,[l.strip()[:70] for l in r.stdout.splitlines() if l.strip().startswith('×')],r.stdout+r.stderr
code,f,out=run(); print('BASE RESULT',code,f)
if code: print(out[-6000:])
c=0; M=M[PART::2]
for name,p,a,b in M:
    s=open(p).read(); assert s.count(a)==1,(name,s.count(a))
    open(p,'w').write(s.replace(a,b)); code,f,_=run(); open(p,'w').write(s); c+=bool(f)
    print('CAUGHT' if f else 'SURVIVED',code,name,'|',len(f),'|',' ## '.join(f[:9]),flush=True)
print(f'RESULT {c}/{len(M)}')
