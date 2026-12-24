import subprocess
D='apps/web/src/features/tasks/task-detail-screen.tsx'
C="router.state.location.pathname === pathname"
H="(deleteTask.isError ? undefined : deleting)"
M=[
('상세 화면이면 어느 업무든 옮김(startsWith)',C,"router.state.location.pathname.startsWith('/tasks/')"),
('다른 화면을 여는 중만 아니면 옮김(status)',C,"router.state.status !== 'pending' && pathname"),
('오늘로 바꿔 가기(replace)',"navigate({ to: '/today' })","navigate({ to: '/today', replace: true })"),
('도는 중이거나 성공일 때만 붙잡음(같아야 함)',H,"(deleteTask.isPending || deleteTask.isSuccess ? deleting : undefined)"),
('붙잡은 행을 살아 있는 행보다 먼저 봄',"tasks[0] ?? "+H,H+" ?? tasks[0]"),
('이동을 mutateAsync().then으로',"deleteTask.mutate({ taskId }, { onSuccess: goToTodayUnlessLeft });","void deleteTask.mutateAsync({ taskId }).then(goToTodayUnlessLeft, () => {});"),
('주소를 답이 온 뒤에 읽음',"    const { pathname } = router.state.location;\n    const goToTodayUnlessLeft = () => {\n","    const goToTodayUnlessLeft = () => {\n      const { pathname } = router.state.location;\n"),
('실패 뒤 다시 눌러도 옛 실패를 보임',"deleteFailed={deleteTask.isError}","deleteFailed={deleteTask.failureCount > 0 || deleteTask.isError}"),
('matchRoute로 견줌(같아야 함)',"if ("+C+")","if (pathname && router.matchRoute({ to: '/tasks/$taskId', params: { taskId } }, { pending: true }))"),
]
src=open(D).read()
for n,a,b in M:
    if src.count(a)!=1: print('## [변이] 못 찾음',n); continue
    open(D,'w').write(src.replace(a,b))
    r=subprocess.run('cd apps/web && NO_COLOR=1 timeout 100 bunx --no-install vitest run src/app/task-detail-delete.test.tsx src/app/task-screens-offline.test.tsx --reporter=dot',shell=True,capture_output=True,text=True)
    o=r.stdout+r.stderr
    print(f"## [변이] {'잡음' if r.returncode else '살아남음'}: {n} | "+' // '.join(sorted({l.strip()[:140] for l in o.splitlines() if ' FAIL ' in l})),flush=True)
    open(D,'w').write(src)
