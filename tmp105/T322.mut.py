H='apps/web/src/features/tasks/still-here.ts'; N='apps/web/src/features/tasks/new-task-screen.tsx'; D='apps/web/src/features/tasks/task-detail-screen.tsx'
MUTANTS=[
('떠 있는지 안 봄',H,"isShown.current && router","router"),
('주소를 안 봄',H,"isShown.current && router.state.location.pathname === ownPathname","isShown.current"),
('늘 거짓',H,"return () => isShown.current && router.state.location.pathname === ownPathname;","return () => false;"),
('주소를 그릴 때마다 다시 잡음',H,"const [ownPathname] = useState(() => router.state.location.pathname);","const ownPathname = router.state.location.pathname;"),
('열린 화면의 주소(resolvedLocation)를 봄',H,"return () => isShown.current && router.state.location.pathname","return () => isShown.current && router.state.resolvedLocation?.pathname"),
('떠날 때 내리지 않음',H,"      isShown.current = false;","      isShown.current = true;"),
('새 업무가 묻지 않음',N,"if (isStillHere()) await","await"),
('새 업무가 누르기 전에 물음',N,"          await submitOnce(toCreateTaskRequest(value), createTask.mutateAsync);\n          if (isStillHere())","          const here = isStillHere();\n          await submitOnce(toCreateTaskRequest(value), createTask.mutateAsync);\n          if (here)"),
('새 업무가 replace로 옮김',N,"navigate({ to: '/today' })","navigate({ to: '/today', replace: true })"),
('새 업무가 이동을 기다리지 않음',N,"if (isStillHere()) await navigate","if (isStillHere()) void navigate"),
('상세가 묻지 않음',D,"if (isStillHere()) void","void"),
('상세가 push로 옮김',D,"{ to: '/today', replace: true }","{ to: '/today' }"),
]
TEST='cd apps/web && bunx --no-install vitest run src/app/new-task-leave.test.tsx src/app/task-detail-delete.test.tsx src/app/task-screens-lost-answer.test.tsx src/app/task-screens-offline.test.tsx'
