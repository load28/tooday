import subprocess,sys
E='apps/web/src/entities/task/'; R=E+'aggregate-reads.ts'
M=[('읽는 중에 바뀌어도 더 읽지 않음',R,"if (!reading.outdated) return result;","return result;"),
('읽는 중인 것도 취소하고 새로 읽음',R,"predicate: (query: Query) => !isReading(query)","predicate: (query: Query) => !isReading(query) || true"),
('읽는 중인 것을 취소만',R,"void client.cancelQueries(others);","void client.cancelQueries({ queryKey: rootKey });"),
('끝나도 읽는 중으로 둠',R,"        readings.delete(reading);","        reading.outdated = true;"),
('떠난 읽기도 읽는 중으로 봄',R," && !reading.signal.aborted",""),
('바뀐 표시를 남기지 않음',R,"for (const reading of readings) reading.outdated = true;",""),
('하나라도 읽는 중이면 나머지도 다시 읽지 않음',R,"reading.queryHash === queryHash && ","queryHash !== '' && "),
('다시 읽지 않음',R,"      void client.invalidateQueries(others).catch(() => {});\n",""),
('받는 중이 아닌 것을 취소하지 않음',R,"      void client.cancelQueries(others);\n",""),
('인사이트만 옛 방식',E+'insights.ts',"if (!signal.aborted) reads.invalidate();","if (signal.aborted) return;\n      void queryClient.cancelQueries({ queryKey: rootKey });\n      void queryClient.invalidateQueries({ queryKey: rootKey }).catch(() => {});"),
('프로젝트 집계만 옛 방식',E+'summaries.ts',"if (!signal.aborted) reads.invalidate();","if (signal.aborted) return;\n      void queryClient.cancelQueries({ queryKey });\n      void queryClient.invalidateQueries({ queryKey }).catch(() => {});"),
('비운 뒤의 결과도 돌려줌',R,"          signal.throwIfAborted();\n",""),
('비운 뒤에도 다시 읽음',E+'insights.ts',"if (!signal.aborted) reads","reads"),
('한 번만 더 읽음',R,"          reading.outdated = false;\n          const result = await request();\n          signal.throwIfAborted();\n          if (!reading.outdated) return result;\n        }","          const result = await request();\n          signal.throwIfAborted();\n          if (!reading.outdated) return result;\n          return await request();\n        }")]
part,parts=int(sys.argv[1]),int(sys.argv[2]); cmd='cd apps/web && timeout 100 bunx vitest run src/entities/task 2>&1'
for i,(n,p,a,b) in enumerate(M):
    if i%parts!=part: continue
    s=open(p).read(); assert a in s,n; open(p,'w').write(s.replace(a,b,1))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True); open(p,'w').write(s)
    f=[l.strip()[:150] for l in r.stdout.splitlines() if l.strip().startswith('FAIL')]
    print('CAUGHT' if r.returncode else 'SURVIVED',n,'|',len(f),'|',' ## '.join(f[:2]),flush=True)
