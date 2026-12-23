import subprocess
S='apps/web/src/entities/task/summaries.ts'
M=[('기준','queryKey','queryKey'),
('initialData로 되돌림',"        schema: projectSummarySchema,","        initialData: initial,\n        schema: projectSummarySchema,"),
('서버의 값을 버림',"  if (initial) queryClient.setQueryData(queryKey, initial);\n",""),
('넣자마자 무효화',"queryClient.setQueryData(queryKey, initial);","{ queryClient.setQueryData(queryKey, initial); void queryClient.invalidateQueries({ queryKey }); }"),
('원본을 먼저 열지 않음(T300)',"      await openCollection(rows);\n",""),
('다시 읽지 않음(T300)',"await openCollection(rows);","await rows.preload();"),
('무한 gcTime',"staleTime: Number.POSITIVE_INFINITY","gcTime: Number.POSITIVE_INFINITY, staleTime: Number.POSITIVE_INFINITY")]
s=open(S).read()
for n,a,b in M:
    if a not in s: print('NOTFOUND',n); continue
    open(S,'w').write(s.replace(a,b,1))
    r=subprocess.run('cd apps/web && timeout 100 bunx --no-install vitest run src/entities/task 2>&1',shell=True,capture_output=True,text=True)
    f=[l for l in r.stdout.splitlines() if 'FAIL' in l and '>' in l]
    print('CAUGHT' if r.returncode else 'SURVIVED',n,'|',len(f),'|',' ## '.join(x.split('>')[-1].strip()[:80] for x in f[:3]),flush=True)
open(S,'w').write(s)
