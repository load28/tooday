H='apps/web/src/features/tasks/stayed-here.ts'; N='apps/web/src/features/tasks/new-task-screen.tsx'; D='apps/web/src/features/tasks/task-detail-screen.tsx'
MUTANTS=[
('떠 있는지 안 봄',H,"    return isShown.current;","    return true;"),
('늘 거짓',H,"    return isShown.current;","    return false;"),
('움직임을 기다리지 않음',H,"    await finishMoving(router);\n",""),
('움직이는 중이면 떠난 것으로 봄',H,"    await finishMoving(router);\n","    if (router.state.isLoading) return false;\n"),
('기다리기 전에 봄',H,"    await finishMoving(router);\n    return isShown.current;","    const shown = isShown.current;\n    await finishMoving(router);\n    return shown;"),
('떠날 때 내리지 않음',H,"      isShown.current = false;","      isShown.current = true;"),
('다시 떠도 올리지 않음(StrictMode)',H,"  const isShown = useRef(false);\n  useLayoutEffect(() => {\n    isShown.current = true;","  const isShown = useRef(true);\n  useLayoutEffect(() => {"),
('useEffect로 봄',H,"useLayoutEffect","useEffect"),
('onLoad까지만 기다림',H,"'onResolved'","'onLoad'"),
('새 업무가 묻지 않음',N,"if (await stayedHere()) await","await"),
('새 업무가 누르기 전에 물음',N,"          await submitOnce(toCreateTaskRequest(value), createTask.mutateAsync);\n          if (await stayedHere())","          const here = await stayedHere();\n          await submitOnce(toCreateTaskRequest(value), createTask.mutateAsync);\n          if (here)"),
('새 업무가 replace로 옮김',N,"navigate({ to: '/today' })","navigate({ to: '/today', replace: true })"),
('새 업무가 이동을 기다리지 않음',N,"stayedHere()) await navigate","stayedHere()) void navigate"),
('비우지 않음',N,"    onSubmit: ({ formApi }) => formApi.reset(),\n",""),
('답이 오자마자 비움',N,"          if (await stayedHere())","          form.reset();\n          if (await stayedHere())"),
('상세가 묻지 않음',D,"if (await stayedHere()) await","await"),
('상세가 push로 옮김',D,"{ to: '/today', replace: true }","{ to: '/today' }"),
('상세가 누르기 전에 물음',D,"    const goToTodayUnlessLeft = async () => {\n      if (await stayedHere())","    const here = stayedHere();\n    const goToTodayUnlessLeft = async () => {\n      if (await here)"),
]
TEST='cd apps/web && bunx --no-install vitest run src/app/new-task-leave.test.tsx src/app/task-detail-delete.test.tsx src/app/task-screens-lost-answer.test.tsx src/app/task-screens-offline.test.tsx'
