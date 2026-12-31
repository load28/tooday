import subprocess
S='apps/web/src/features/tasks/task-detail-screen.tsx'
C="  const commitOnLeaving = useEffectEvent(commitTitle);\n"
E="  useEffect(() => () => commitOnLeaving(), []);\n"
IG="  // biome-ignore lint/correctness/useExhaustiveDependencies: mutant\n"
ev=lambda b:[(C,"  const commitOnLeaving = useEffectEvent(() => { "+b+" });\n")]
dep=lambda d:[(E,IG+"  useEffect(() => () => commitOnLeaving(), ["+d+"]);\n")]
R=lambda x:ev(x)
M=[('reset을 commitTitle보다 먼저',R("renameTask.reset(); commitTitle();")),
('reset만',R("renameTask.reset();")),
('남이 바꿨으면 떠날 때 안 보냄',R("if (titleDraft && !renameTask.isPending && !renameTask.isError && task.title !== titleDraft.startedFrom) return; commitTitle(); renameTask.reset();")),
('reset 넣은 것(잡히면 안 됨)',R("commitTitle(); renameTask.reset();")),
]
src=open(S).read(); sh=lambda c:subprocess.run(c,shell=True,capture_output=True,text=True,errors='replace',cwd='apps/web')
for name,ed in M:
    out=src
    for a,b in ed:
        assert out.count(a)==1,(name,a); out=out.replace(a,b)
    open(S,'w').write(out)
    t=sh('tsc --noEmit -p .')
    r=sh('timeout 120 vitest run src/features/tasks/task-detail-screen.test.tsx src/app/task-detail-delete.test.tsx 2>&1')
    bad=sorted({l.split(' > ')[-1].strip()[:80] for l in r.stdout.splitlines() if ' FAIL ' in l})
    print(f"M| {'타입오류' if t.returncode else ''}{'잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
open(S,'w').write(src)
