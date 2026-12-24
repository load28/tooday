R='apps/web/src/routes/_app/tasks/$taskId/route.tsx'
D='apps/web/src/features/tasks/task-detail-screen.tsx'
TEST='cd apps/web && bunx --no-install vitest run src/app/task-detail-delete.test.tsx src/app/task-screens-offline.test.tsx --reporter=dot'
J="router.state.location.pathname === ownPathname"
MUTANTS=[
('지우는 동안 붙잡지 않음',D,"tasks[0] ?? (isDeleting ? deleting : undefined)","tasks[0]"),
('실패해도 붙잡음',D,"(isDeleting ? deleting : undefined)","deleting"),
('도는 동안만 붙잡음',D,"(isDeleting ? deleting : undefined)","(deleteTask.isPending ? deleting : undefined)"),
('성공한 뒤에만 붙잡음',D,"(isDeleting ? deleting : undefined)","(deleteTask.isSuccess ? deleting : undefined)"),
('붙잡은 행을 먼저 봄',D,"tasks[0] ?? (isDeleting ? deleting : undefined)","(isDeleting ? deleting : undefined) ?? tasks[0]"),
('지우는 업무를 안 적음',D,"    setDeleting(task);\n",""),
('성공한 뒤 풀림',D,"deleteTask.isPending || deleteTask.isSuccess","deleteTask.isPending"),
('도는 동안 풀림',D,"deleteTask.isPending || deleteTask.isSuccess","deleteTask.isSuccess"),
('버튼만 성공한 뒤 풀림',D,"isDeleting={isDeleting}","isDeleting={deleteTask.isPending}"),
('실패해도 옮김',D,"onSuccess: goToTodayUnlessLeft","onSettled: goToTodayUnlessLeft"),
('답 전에 옮김',D,"    setDeleting(task);\n","    setDeleting(task);\n    navigate({ to: '/today' });\n"),
('옮기지 않음',D,"{ onSuccess: goToTodayUnlessLeft }","{}"),
('기록에 더함',D,", replace: true",""),
('떠나도 옮김',D,"if ("+J+") void","void"),
('떠났을 때만 옮김',D,J,"router.state.location.pathname !== ownPathname"),
('답이 왔을 때 다 열린 주소로 견줌',D,J,"router.state.resolvedLocation?.pathname === ownPathname"),
('누를 때 가장 새 주소를 잡음',D,"    setDeleting(task);\n","    const ownPathname = router.state.location.pathname;\n    setDeleting(task);\n"),
('누를 때 다 열린 주소를 잡음',D,"    setDeleting(task);\n","    const ownPathname = router.state.resolvedLocation?.pathname;\n    setDeleting(task);\n"),
('buildLocation으로 잡음',D,"useState(() => router.state.location.pathname)","useState(() => router.buildLocation({ to: '/tasks/$taskId', params: { taskId } }).pathname)"),
('그릴 때마다 다시 잡음',D,"const [ownPathname] = useState(() => router.state.location.pathname);","const ownPathname = router.state.location.pathname;"),
('업무 상세면 옮김',D,J,"router.state.location.pathname.startsWith('/tasks/')"),
('업무가 바뀌어도 화면을 이어 씀',R," key={taskId}",""),
('실패를 안 보임',D,"deleteFailed={deleteTask.isError}","deleteFailed={false}"),
]

MUTANTS=[m for m in MUTANTS if m[0] in ('그릴 때마다 다시 잡음','누를 때 가장 새 주소를 잡음','떠나도 옮김','누를 때 다 열린 주소를 잡음')]
