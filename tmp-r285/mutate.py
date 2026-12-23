import subprocess,os
os.environ['NO_COLOR']='1'
V='apps/web/src/entities/task/server-cache.ts'; X='apps/web/src/entities/task/context.tsx'
R="    recordVersions(delta.tasks);\n"; AP="    await applyProjectChanges(delta.projects);\n"
M=[
 ('델타를 반영한 뒤에 적기',V,[(R,''),(AP,AP+R)]),
 ('지운 업무는 적지 않기',V,[('recordVersions(delta.tasks)','recordVersions(delta.tasks.filter((t) => !t.deleted))')]),
 ('범위 안의 업무만 적기',V,[('recordVersions(delta.tasks)','recordVersions(delta.tasks.filter((t) => taskRows.has(t.id)))')]),
 ('앞 쪽의 판정을 뒤 쪽이 지우기',V,[('aggregatesOutdated ||= delta','aggregatesOutdated = delta')]),
 ('받기에 실패하면 무효화하지 않기',V,[('readPages().finally(refreshOutdatedAggregates)','readPages().then(refreshOutdatedAggregates)')]),
 ('답이 이미 적은 버전이면 무효화하지 않기',V,[("    recordVersions([change]);\n","    if (!isUnreported(change)) return;\n    recordVersions([change]);\n")]),
 ('다시 맞춘 뒤 무효화하지 않기',V,[("snapshot.cursor));\n    invalidateAggregates();","snapshot.cursor));")]),
 ('버전 낮추기',V,[('const unreported = changes.filter(isUnreported);','const unreported = changes;')]),
 ('적기를 판정보다 먼저',V,[(R,''),("    aggregatesOutdated ||= delta",R+"    aggregatesOutdated ||= delta")]),
 ('같은 버전도 옛것으로',X,[('version < (reportedVersions','version <= (reportedVersions')]),
]
T='node_modules/.bin/vitest run src/entities/task src/features/insights'
def run():
    r=subprocess.run(T,shell=True,cwd='apps/web',capture_output=True,text=True)
    return r.returncode,[l.strip()[:80] for l in r.stdout.splitlines() if l.strip().startswith('×')],r.stdout+r.stderr
code,f,out=run(); print('BASE RESULT',code,f)
for name,p,edits in M:
    s=t=open(p).read()
    for a,b in edits:
        assert t.count(a)==1,(name,a,t.count(a)); t=t.replace(a,b)
    open(p,'w').write(t); code,f,_=run(); open(p,'w').write(s)
    print('CAUGHT' if code else 'SURVIVED',code,name,'|',len(f),'|',' ## '.join(f[:3]),flush=True)
