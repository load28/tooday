R='apps/web/src/routes/_app/tasks/$taskId/route.tsx'
D='apps/web/src/features/tasks/task-detail-screen.tsx'
TEST='cd apps/web && bunx --no-install vitest run src/app/task-detail-delete.test.tsx src/app/task-screens-offline.test.tsx --reporter=dot'
MUTANTS=[
('지우는 동안 붙잡지 않음',D,"tasks[0] ?? (deleteTask.isError ? undefined : deleting)","tasks[0]"),
('실패해도 붙잡음',D,"(deleteTask.isError ? undefined : deleting)","deleting"),
('도는 동안만 붙잡음',D,"(deleteTask.isError ? undefined : deleting)","(deleteTask.isPending ? deleting : undefined)"),
('성공한 뒤에만 붙잡음',D,"(deleteTask.isError ? undefined : deleting)","(deleteTask.isSuccess ? deleting : undefined)"),
('지우는 업무를 안 적음',D,"    setDeleting(task);\n",""),
('성공한 뒤 다시 눌림',D,"deleteTask.isPending || deleteTask.isSuccess","deleteTask.isPending"),
('도는 동안 다시 눌림',D,"deleteTask.isPending || deleteTask.isSuccess","deleteTask.isSuccess"),
('실패해도 옮김',D,"onSuccess: goToTodayUnlessLeft","onSettled: goToTodayUnlessLeft"),
('답 전에 옮김',D,"    setDeleting(task);\n","    setDeleting(task);\n    navigate({ to: '/today' });\n"),
('옮기지 않음',D,"{ onSuccess: goToTodayUnlessLeft }","{}"),
('떠나도 옮김',D,"if (router.state.location.pathname === pathname) void","void"),
('떠났을 때만 옮김',D,"router.state.location.pathname === pathname","router.state.location.pathname !== pathname"),
('다 열린 화면으로 견줌',D,"router.state.location.pathname === pathname","router.state.resolvedLocation?.pathname === pathname"),
('업무가 바뀌어도 화면을 이어 씀',R," key={taskId}",""),
('실패를 안 보임',D,"deleteFailed={deleteTask.isError}","deleteFailed={false}"),
]
