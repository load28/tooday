import subprocess
D='apps/web/src/entities/task/'
S=D+'summaries.ts'; C=D+'server-cache.ts'; A=D+'aggregates.ts'; R=D+'aggregate-retry.ts'
seed="  if (initial) queryClient.setQueryData(queryKey, initial);\n"
pre="    async preload() {\n      await openCollection(rows);"
opt="        schema: projectSummarySchema,"
M=[
('기준',S,[]),
('열 때 넣음',S,[(seed,''),(pre,"    async preload() {\n      if (initial && !queryClient.getQueryData(queryKey)) queryClient.setQueryData(queryKey, initial);\n      await openCollection(rows);")]),
('처음 열 때 한 번만 넣음(절반)',S,[(seed,"  let once = initial;\n"),(pre,"    async preload() {\n      if (once) queryClient.setQueryData(queryKey, once);\n      once = undefined;\n      await openCollection(rows);")]),
('버려지면 다시 넣음',S,[(seed,seed+"  queryClient.getQueryCache().subscribe((event) => {\n    if (initial && event.type === 'removed') queueMicrotask(() => queryClient.setQueryData(queryKey, initial));\n  });\n")]),
('빈 목록은 안 넣음',S,[(seed,"  if (initial?.length) queryClient.setQueryData(queryKey, initial);\n")]),
('첫 읽기의 답으로 씀(절반)',S,[(seed,"  let once = initial;\n"),("          await untilCursor();","          if (once) {\n            const given = once;\n            once = undefined;\n            return given;\n          }\n          await untilCursor();")]),
('placeholder로 씀',S,[(seed,''),(opt,"        placeholderData: initial,\n"+opt)]),
('열 때마다 다시 읽음',S,[("queries: { staleTime: Number.POSITIVE_INFINITY }","queries: { staleTime: Number.POSITIVE_INFINITY, refetchOnMount: 'always' }")]),
('staleTime 0',S,[("queries: { staleTime: Number.POSITIVE_INFINITY }","queries: { staleTime: 0 }")]),
('버리는 시간 0',S,[("queries: { staleTime: Number.POSITIVE_INFINITY }","queries: { staleTime: Number.POSITIVE_INFINITY, gcTime: 0 }")]),
('무효화가 표시만',S,[("if (!signal.aborted) reads.invalidate();","if (!signal.aborted) void queryClient.invalidateQueries({ queryKey, refetchType: 'none' });")]),
('무효화 대신 지움',S,[("if (!signal.aborted) reads.invalidate();","if (!signal.aborted) queryClient.removeQueries({ queryKey });")]),
('다시 여는 회복을 뺌(T300)',S,[("await openCollection(rows);","await rows.preload();")]),
('계정이 바뀌어도 되풀이',R,[(" && !(error instanceof AccountChangedError)","")]),
('만료 뒤 집계를 안 읽음',C,[("snapshot.cursor));\n    aggregates.invalidate();","snapshot.cursor));")]),
('델타로 온 변경을 안 셈',A,[("      outdated ||= projects.some(isUnreportedProject) || tasks.some(isUnreportedTask);\n","")]),
('내 저장을 안 셈',A,[("      recordVersions([change]);\n      invalidate();","      recordVersions([change]);")]),
('SSR 값을 안 넘김',C,[("    initialSummaries: options.initial?.summaries,\n","")]),
]
for n,p,rs in M:
    s=open(p).read(); t=s
    for a,b in rs:
        assert t.count(a)==1,(n,a,t.count(a)); t=t.replace(a,b)
    open(p,'w').write(t)
    r=subprocess.run('cd apps/web && timeout 120 bunx --no-install vitest run src/entities/task 2>&1',shell=True,capture_output=True,text=True)
    open(p,'w').write(s)
    f=sorted({l.strip()[:220] for l in r.stdout.splitlines() if 'FAIL' in l and '>' in l})
    mine=[x for x in f if 'server-summaries' in x]
    print('##MUT','CAUGHT' if r.returncode else 'SURVIVED',n,'| new',len(mine),'other',len(f)-len(mine),flush=True)
    for x in f[:5]: print('##  ',x,flush=True)
