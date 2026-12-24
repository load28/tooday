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
('실패해도 옮김',D,"onSuccess: () => navigate","onSettled: () => navigate"),
('답 전에 옮김',D,"    setDeleting(task);\n","    setDeleting(task);\n    navigate({ to: '/today' });\n"),
('옮기지 않음',D,"{ onSuccess: () => navigate({ to: '/today' }) }","{}"),
('실패를 안 보임',D,"deleteFailed={deleteTask.isError}","deleteFailed={false}"),
]
