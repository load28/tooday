import subprocess
S='apps/web/src/features/tasks/task-detail-screen.tsx'
C="  const commitOnLeaving = useEffectEvent(commitTitle);\n"
E="  useEffect(() => () => commitOnLeaving(), []);\n"
IG="  // biome-ignore lint/correctness/useExhaustiveDependencies: mutant\n"
ev=lambda b:[(C,"  const commitOnLeaving = useEffectEvent(() => { "+b+" });\n")]
dep=lambda d:[(E,IG+"  useEffect(() => () => commitOnLeaving(), ["+d+"]);\n")]
M=[('main으로 되돌림',ev('')),
('useLayoutEffect',[("import { useEffect, ","import { useLayoutEffect, "),("  useEffect(() => ()","  useLayoutEffect(() => ()")]),
('남이 바꿨으면 떠날 때 안 보냄',ev("if (titleDraft && !renameTask.isPending && !renameTask.isError && task.title !== titleDraft.startedFrom) return; commitTitle();")),
('지우기 시작할 때도 정리',dep('isDeleting')),
('저장이 끝날 때도 정리',dep('renameTask.isPending')),
('실패할 때도 정리',dep('renameTask.isError')),
('시트를 열 때도 정리',dep('activeSheet')),
('지우는 중이면 떠날 때 안 보냄',ev("if (!isDeleting) commitTitle();")),
('떠날 때 빈칸을 다듬지 않고 견줌',ev("if (titleDraft && titleDraft.text !== '' && titleDraft.text !== titleDraft.startedFrom) commitTitle();")),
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
