W='apps/web/src/features/insights/'
T,C,D,V,O=[W+f for f in ('insight-text.ts','evidence-charts.tsx','diagnosis-list.tsx','insights-view.tsx','overdue-section.tsx')]
S,B='packages/shared/src/insights.ts','apps/bff/src/modules/task/insights.ts'
MUTANTS=[
('이름 없는 프로젝트에는 점이 없음',O,"{project ? <Dot","{project?.name ? <Dot"),
('이름 없는 프로젝트를 프로젝트 없음으로 부름',O,"aria-label={project.name ?? undefined}","aria-label={project.name ?? t.common.noProject}"),
('프로젝트를 이름으로 찾음',O,"[row.projectId, row]","[row.name, row]"),
('색을 안 씀',O,"tone={project.color ?? 'gray'}","tone=\"gray\""),
('색 없는 프로젝트에 다른 색',O,"tone={project.color ?? 'gray'}","tone={project.color ?? 'blue'}"),
('창에 없는 프로젝트에도 점',O,"{project ? <Dot size=\"sm\" tone={project.color ?? 'gray'} aria-label={project.name ?? undefined} /> : null}","<Dot size=\"sm\" tone={project?.color ?? 'gray'} aria-label={project?.name ?? undefined} />"),
('프로젝트 없음에는 점이 없음',O,"task.projectId === null ? { name: t.common.noProject, color: null } : projects.get(task.projectId)","projects.get(task.projectId)"),
('바꾸지 않은 코드',S,"","")
]
import subprocess,sys,re
CHECKS=[('타입','(cd packages/shared && tsc --noEmit) && (cd apps/web && tsc --noEmit) && (cd apps/bff && tsc --noEmit)'),('웹','cd apps/web && vitest run src/features/insights src/entities/task/insights.fixture.test.ts')]
k,n=map(int,sys.argv[1].split('/'))
for i,(name,file,old,new) in enumerate(MUTANTS):
    if i%n!=k: continue
    s=open(file).read()
    if old and s.count(old)<1: print('MUT|못 찾음|'+name); continue
    open(file,'w').write(s.replace(old,new) if old else s)
    got=[]
    for label,cmd in CHECKS:
        r=subprocess.run(['timeout','300','bash','-c',cmd],capture_output=True,text=True,errors='replace')
        if r.returncode:
            o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
            got.append(label+':'+' // '.join(sorted({l.strip()[-90:] for l in o.splitlines() if ' FAIL ' in l or '(fail)' in l or 'error TS' in l})[:3]))
    open(file,'w').write(s)
    print(f"MUT|{'잡음' if got else '살아남음'}|{name}|{' ## '.join(got)}",flush=True)
