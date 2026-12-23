import subprocess,sys
E='apps/web/src/entities/task/'; R=E+'aggregate-reads.ts'
M=[('읽는 중에 바뀌어도 더 읽지 않음',R,"if (!reading.outdated) return result;","return result;"),
('읽는 중인 것도 취소하고 새로 읽음',R,"!readings.has(queryHash)","true"),
('읽는 중인 것을 취소만',R,"void client.cancelQueries(notReading);","void client.cancelQueries({ queryKey: rootKey });"),
('끝나도 읽는 중으로 둠',R,"        if (readings.get(hash) === reading) readings.delete(hash);\n",""),
('뒤에 시작한 읽기의 표시까지 지움',R,"if (readings.get(hash) === reading) readings","readings"),
('실패하면 표시를 안 지움',R,"      } finally {\n        if (readings.get(hash) === reading) readings.delete(hash);\n      }","      } catch (error) {\n        throw error;\n      }"),
('바뀐 표시를 남기지 않음',R,"for (const reading of readings.values()) reading.outdated = true;","")
,('하나라도 읽는 중이면 나머지도 다시 읽지 않음',R,"!readings.has(queryHash)","readings.size === 0 && queryHash !== ''"),
('다시 읽지 않고 오래됨 표시도 안 함',R,"      void client.invalidateQueries(notReading).catch(() => {});\n",""),
('인사이트만 옛 방식',E+'insights.ts',"if (!signal.aborted) reads.invalidate();","if (signal.aborted) return;\n      void queryClient.cancelQueries({ queryKey: rootKey });\n      void queryClient.invalidateQueries({ queryKey: rootKey }).catch(() => {});"),
('프로젝트 집계만 옛 방식',E+'summaries.ts',"if (!signal.aborted) reads.invalidate();","if (signal.aborted) return;\n      void queryClient.cancelQueries({ queryKey });\n      void queryClient.invalidateQueries({ queryKey }).catch(() => {});"),
('비운 뒤에도 다시 읽음(인사이트)',E+'insights.ts',"if (!signal.aborted) reads","reads"),
('비운 뒤에도 다시 읽음(프로젝트)',E+'summaries.ts',"if (!signal.aborted) reads","reads"),
('처음 한 번만 더 읽음',R,"for (;;) {\n          reading.outdated = false;","for (let n = 0; ; n++) {\n          reading.outdated = false;"),]
M[-1]=(M[-1][0],R,"          reading.outdated = false;\n          const result = await request();\n          if (!reading.outdated) return result;\n        }","          const result = await request();\n          if (!reading.outdated) return result;\n          return await request();\n        }")
part,parts=int(sys.argv[1]),int(sys.argv[2]); cmd='cd apps/web && timeout 100 bunx vitest run src/entities/task 2>&1'
for i,(n,p,a,b) in enumerate(M):
    if i%parts!=part: continue
    s=open(p).read(); assert a in s,n; open(p,'w').write(s.replace(a,b,1))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True); open(p,'w').write(s)
    f=[l.strip()[:150] for l in r.stdout.splitlines() if l.strip().startswith('FAIL')]
    print('CAUGHT' if r.returncode else 'SURVIVED',n,'|',len(f),'|',' ## '.join(f[:2]),flush=True)
