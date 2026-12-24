S='apps/web/src/features/tasks/stayed-here.ts'; N='apps/web/src/features/tasks/new-task-screen.tsx'; D='apps/web/src/features/tasks/task-detail-screen.tsx'; O='apps/web/src/shared/submit-once.ts'
MUTANTS=[
('onLoad에서 끝났다고 봄',S,"'onResolved'","'onLoad'"),
('onBeforeRouteMount에서 끝났다고 봄',S,"'onResolved'","'onBeforeRouteMount'"),
('onBeforeLoad에서 끝났다고 봄',S,"'onResolved'","'onBeforeLoad'"),
('onRendered에서 끝났다고 봄',S,"'onResolved'","'onRendered'"),
('조건을 뒤집음',S,"if (!router.state.isLoading)","if (router.state.isLoading)"),
('구독을 풀지 않음(같은 뜻 예상)',S,"      unsubscribe();\n",""),
('useEffect(같은 뜻 예상)',S,"useLayoutEffect","useEffect"),
('기다린 뒤 주소까지 같아야 함',S,"    await finishMoving(router);\n    return isShown.current;","    const at = router.state.location.pathname;\n    await finishMoving(router);\n    return isShown.current && router.state.location.pathname === at;"),
('제목만 비움',N,"formApi.reset()","formApi.setFieldValue('title', '')"),
('시간과 프로젝트를 남기고 비움',N,"formApi.reset()","formApi.reset({ ...formApi.state.values, title: '' })"),
('실패해도 비움',N,"    onSubmit: ({ formApi }) => formApi.reset(),","    onSubmit: ({ formApi }) => formApi.reset(),\n    onSubmitInvalid: ({ formApi }) => formApi.reset(),"),
('답이 오면 비우고 기다림',N,"          if (await stayedHere()) await","          form.reset();\n          if (await stayedHere()) await"),
('비우기 대신 남은 곳에서만 옮긴 뒤 제출을 안 끝냄',N,"          if (await stayedHere()) await navigate({ to: '/today' });","          if (await stayedHere()) await navigate({ to: '/today' });\n          await new Promise(() => {});"),
('이동을 기다리지 않음',N,"if (await stayedHere()) await navigate","if (await stayedHere()) void navigate"),
('상세가 늘 옮김',D,"if (await stayedHere()) await","await"),
('상세가 옮기지 않음',D,"      if (await stayedHere()) await navigate({ to: '/today', replace: true });","      await stayedHere();"),
('성공한 id를 버리지 않음(T277)',O,"      settle();\n      return result;","      return result;"),
('실패하면 늘 id를 버림(T277)',O,"if (hasAppErrorCode(error, spentIdCode)) settle();","settle();"),
('같은 내용이어도 늘 새 id(T277)',O,"unsettledIds.get(key) ?? crypto.randomUUID()","crypto.randomUUID()"),
]
TEST='cd apps/web && bunx --no-install vitest run src/app/new-task-leave.test.tsx src/app/task-detail-delete.test.tsx src/app/task-screens-lost-answer.test.tsx src/app/task-screens-offline.test.tsx'
