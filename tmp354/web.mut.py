W='apps/web/src/'
R,A,P,I,S,C,V,L=W+'router.tsx',W+'routes/_app/route.tsx',W+'routes/_public/route.tsx',W+'routes/index.tsx',W+'entities/auth/server-cache.ts',W+'entities/task/cache-session.ts',W+'entities/auth/session-view.ts',W+'app/import-or-reload.ts'
TEST='cd apps/web && NO_COLOR=1 bunx --no-install vitest run 2>&1'
MUTANTS=[
('떠난 뒤 확인을 뺌',A,"    signal.throwIfAborted();\n",""),
('뷰를 안 엶',A,"    await context.auth.sessionView().preload();\n",""),
('코드를 안 기다림',A,"    await context.loadSignedInCode(signal);\n","    void context.loadSignedInCode(signal);\n"),
('신호를 안 넘김',A,"loadSignedInCode(signal)","loadSignedInCode()"),
('hydrate가 코드를 안 기다림',R,"      await loadSignedInCode();\n","      void loadSignedInCode();\n"),
('hydrate가 코드를 안 받음',R,"      await loadSignedInCode();\n",""),
('뷰를 안 건넴',R,"    auth.provideView(createSessionView);\n",""),
('업무 캐시를 안 건넴',R,"    taskCacheSession.provideCache(createTaskServerCache);\n",""),
('실패해도 새로 안 엶',R,"importOrReload(importSignedInCode, signal)","importSignedInCode()"),
('신호를 버림',R,"importOrReload(importSignedInCode, signal)","importOrReload(importSignedInCode)"),
('뷰를 부를 때마다 만듦',S,"view ??= createView","view = createView"),
('뷰를 안 정리함',S,"      await view?.dispose();\n",""),
('떠났는지 안 봄',L,"    signal?.throwIfAborted();\n",""),
('늘 새로 엶',L," || window.sessionStorage.getItem(reloadedKey)",""),
('표시를 안 남김',L,"    window.sessionStorage.setItem(reloadedKey, '1');\n",""),
('파일을 안 가림',L,"${String(error)}",""),
('서버도 새로 엶',L,"typeof window === 'undefined' || ",""),
('새로 열고 던짐',L,"return new Promise(() => {});","throw error;"),
('세션 뷰를 다른 원본으로',V,"        ...query,\n","        ...query,\n        queryKey: ['other'],\n"),
('앞 사용자의 캐시를 돌려줌',C,"if (current?.userId !== userId)","if (!current)"),
('복원에 처음 값을 안 줌',C,"current = open(initial.userId, initial)","current = open(initial.userId)"),
('실시간을 안 넘김',C,"{ initial, realtime }","{ initial, realtime: false }"),
]
