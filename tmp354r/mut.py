import subprocess,re,sys
K,N=map(int,sys.argv[1].split('/'))
W='apps/web/src/'
M=[
("떠난 뒤 확인을 뷰를 열기 전으로",W+'routes/_app/route.tsx',"    await context.auth.sessionView().preload();\n    signal.throwIfAborted();\n","    signal.throwIfAborted();\n    await context.auth.sessionView().preload();\n"),
("새로 연 표시를 파일과 무관하게",W+'app/import-or-reload.ts',"`tooday:reloaded:${String(error)}`","'tooday:reloaded'"),
("표시를 남기지 않음(끝없이 새로 열기)",W+'app/import-or-reload.ts',"    window.sessionStorage.setItem(reloadedKey, '1');\n",""),
("새로 연 뒤 끝나 버림",W+'app/import-or-reload.ts',"    return new Promise(() => {});","    throw error;"),
("뷰를 읽을 때마다 새로 만듦",W+'entities/auth/server-cache.ts',"view ??= createView","view = createView"),
("hydrate가 원본을 버림",W+'entities/task/cache-session.ts',"current = open(initial.userId, initial);","current = open(initial.userId);"),
("hydrate가 코드를 안 기다림",W+'router.tsx',"      const canRestore = await loadSignedInCode().then(\n        () => true,\n        () => false,\n      );\n","      void loadSignedInCode();\n      const canRestore = true;\n"),
("두 번째 실패를 던짐(앞 head)",W+'router.tsx',"        () => false,\n","        (error) => {\n          throw error;\n        },\n"),
("실패해도 복원함",W+'router.tsx',"        () => false,\n","        () => true,\n"),
("받아도 복원하지 않음",W+'router.tsx',"        () => true,\n","        () => false,\n"),
("로그인 뒤 앞 사용자 데이터를 안 비움",W+'entities/auth/server-cache.ts',"    await transport.clearUserData();\n    signal.throwIfAborted();","    signal.throwIfAborted();"),
("다른 사용자면 비우기를 뺌",W+'routes/_app/route.tsx',"    if (context.taskCacheSession.userId && context.taskCacheSession.userId !== user.id) await context.endSession();\n",""),
]
subprocess.run('git add -A apps && git -c user.name=t -c user.email=t@t commit -qm t',shell=True)
for n,p,a,b in M[K::N]:
    s=open(p).read()
    if s.count(a)!=1: print('## 못 찾음',n,s.count(a)); continue
    open(p,'w').write(s.replace(a,b))
    r=subprocess.run('cd apps/web && NO_COLOR=1 timeout 300 bunx --no-install vitest run 2>&1',shell=True,capture_output=True,text=True).stdout
    f=sorted(set(re.findall(r'FAIL\s+(.*)',r)))
    print('##','잡음' if f else '놓침','|',n,'|',f[:2],re.findall(r'Tests .*',r)[:1],flush=True)
    open(p,'w').write(s)
