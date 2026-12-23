import subprocess
p='apps/web/src/entities/task/summaries.ts'
line="  if (initial) queryClient.setQueryData(queryKey, initial);\n"
opt="        schema: projectSummarySchema,"
M=[
('기준',[(line,line)]),
('initialData로 되돌림',[(line,''),(opt,"        initialData: initial,\n"+opt)]),
('둘 다 줌(절반)',[(opt,"        initialData: initial,\n"+opt)]),
('initialData에 받은 때도 줌',[(line,"  const initialDataUpdatedAt = Date.now();\n"),(opt,"        initialData: initial,\n        initialDataUpdatedAt,\n"+opt)]),
('initialData를 한 번만 줌',[(line,"  let once = initial;\n"),(opt,"        initialData: () => {\n          const given = once;\n          once = undefined;\n          return given;\n        },\n"+opt)]),
('서버의 값을 버림',[(line,'')]),
('넣자마자 무효화',[(line,line+"  void queryClient.invalidateQueries({ queryKey });\n")]),
('넣은 때를 0으로',[(line,"  if (initial) queryClient.setQueryData(queryKey, initial, { updatedAt: 0 });\n")]),
('다른 키에 넣음',[(line,"  if (initial) queryClient.setQueryData(['project-summaries'], initial);\n")]),
('버리지 않음(gcTime 무한)',[("queries: { staleTime: Number.POSITIVE_INFINITY }","queries: { staleTime: Number.POSITIVE_INFINITY, gcTime: Number.POSITIVE_INFINITY }")]),
('initialData + gcTime 무한',[(line,''),(opt,"        initialData: initial,\n"+opt),("        gcTime,\n      }),\n    ),\n  );\n  function view","        gcTime: Number.POSITIVE_INFINITY,\n      }),\n    ),\n  );\n  function view")]),
('무효화가 보는 것만 표시',[("if (!signal.aborted) reads.invalidate();","if (!signal.aborted && queryClient.isFetching() + Number(queryClient.getQueryCache().find({ queryKey })?.isActive() ?? 0) > 0) reads.invalidate();")]),
]
M+=[('끝낼 때 집계를 먼저 비움',None),('무효화해도 읽던 것이 없으면 놓침',None)]
SC='apps/web/src/entities/task/server-cache.ts'; AR='apps/web/src/entities/task/aggregate-reads.ts'
O={'끝낼 때 집계를 먼저 비움':(SC,"      await db.cleanup();\n      scopes.clear();\n      aggregates.clear();","      aggregates.clear();\n      await db.cleanup();\n      scopes.clear();"),
'무효화해도 읽던 것이 없으면 놓침':(AR,"      readAgain({ queryKey: rootKey, predicate: (query) => !isReading(query) });","      readAgain({ queryKey: rootKey, type: 'active', predicate: (query) => !isReading(query) });")}
P0=p
for n,rs in M:
    if rs is None: p,a,b=O[n]; rs=[(a,b)]
    else: p=P0
    s=open(p).read()
    t=s
    for a,b in rs:
        assert t.count(a)==1,(n,a,t.count(a)); t=t.replace(a,b)
    open(p,'w').write(t)
    r=subprocess.run('cd apps/web && timeout 120 bunx --no-install vitest run src/entities/task 2>&1',shell=True,capture_output=True,text=True)
    open(p,'w').write(s)
    f=[l.strip()[:200] for l in r.stdout.splitlines() if 'FAIL' in l and '>' in l]
    mine=[x for x in f if 'server-summaries' in x]
    print('##MUT','CAUGHT' if r.returncode else 'SURVIVED',n,'| new',len(mine),'other',len(f)-len(mine),flush=True)
    if n!='x':
      for x in f[:12]: print('##  ',x,flush=True)
