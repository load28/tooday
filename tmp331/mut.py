import subprocess
D='apps/web/src/features/tasks/task-detail-screen.tsx'
C="router.state.location.pathname === pathname"
H="(deleteTask.isError ? undefined : deleting)"
M=[
('업무 상세면 옮김(startsWith)',"router.state.location.pathname === ownPathname","ownPathname && router.state.location.pathname.startsWith('/tasks/')"),
('누른 때의 location',"  const onDelete = () => {\n","  const onDelete = () => {\n    const ownPathname = router.state.location.pathname;\n"),
('누른 때의 resolvedLocation',"  const onDelete = () => {\n","  const onDelete = () => {\n    const ownPathname = router.state.resolvedLocation?.pathname;\n"),
('그릴 때마다 주소를 잡음',"const [ownPathname] = useState(() => router.state.location.pathname);","const ownPathname = router.state.location.pathname;"),
('답이 왔을 때 resolvedLocation과 견줌',"router.state.location.pathname === ownPathname","router.state.resolvedLocation?.pathname === ownPathname"),
('기록에 더함',", replace: true",""),
('붙잡은 행을 먼저 봄',"tasks[0] ?? (isDeleting ? deleting : undefined)","(isDeleting ? deleting : undefined) ?? tasks[0]"),
('도는 동안만 지우는 중',"deleteTask.isPending || deleteTask.isSuccess","deleteTask.isPending"),
('성공해야 지우는 중',"deleteTask.isPending || deleteTask.isSuccess","deleteTask.isSuccess"),
('실패해도 붙잡음',"(isDeleting ? deleting : undefined)","deleting"),
('실패를 안 보임',"deleteFailed={deleteTask.isError}","deleteFailed={false}"),
('떠나도 옮김',"if (router.state.location.pathname === ownPathname) void","void"),
]
src=open(D).read()
for n,a,b in M:
    if src.count(a)!=1: print('## [변이] 못 찾음',n); continue
    open(D,'w').write(src.replace(a,b))
    r=subprocess.run('cd apps/web && NO_COLOR=1 timeout 100 bunx --no-install vitest run src/app/task-detail-delete.test.tsx src/app/task-screens-offline.test.tsx --reporter=dot',shell=True,capture_output=True,text=True)
    o=r.stdout+r.stderr
    print(f"## [변이] {'잡음' if r.returncode else '살아남음'}: {n} | "+' // '.join(sorted({l.strip()[:140] for l in o.splitlines() if ' FAIL ' in l})),flush=True)
    open(D,'w').write(src)
