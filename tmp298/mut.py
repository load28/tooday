import subprocess, sys
E='apps/web/src/entities/task/'; R=E+'aggregate-reads.ts'; I=E+'insights.ts'; S=E+'summaries.ts'
OLD="if (signal.aborted) return;\n      void queryClient.cancelQueries({ queryKey%s });\n      void queryClient.invalidateQueries({ queryKey%s }).catch(() => {});"
CALL="if (!signal.aborted) reads.invalidate();"
MARK="for (const reading of readings) reading.outdated = true;"
LOOP="""        do {
          reading.outdated = false;
          [answer] = await Promise.allSettled([request()]);
          signal.throwIfAborted();
        } while (reading.outdated);
"""
INV="      void client.invalidateQueries(notReading).catch(() => {});\n"
CAN="      void client.cancelQueries(notReading);\n"
M=[
('읽는 중에 바뀌어도 더 읽지 않음',R,"while (reading.outdated);","while (false);"),
('읽는 중인 것도 취소하고 새로 읽음',R,"=> !isReading(query) }","=> !isReading(query) || true }"),
('끝나도 읽는 중으로 둠',R,"        readings.delete(reading);","        reading.outdated = true;"),
('성공했을 때만 읽는 중에서 뺌',R,"        if (answer.status === 'rejected') throw answer.reason;\n        return answer.value;\n      } finally {\n        readings.delete(reading);\n      }","        if (answer.status === 'rejected') throw answer.reason;\n        readings.delete(reading);\n        return answer.value;\n      } finally {\n        reading.outdated = false;\n      }"),
('떠난 읽기도 읽는 중으로 봄',R," && !reading.signal.aborted",""),
('바뀐 표시를 남기지 않음',R,"      "+MARK+"\n",""),
('먼저 읽던 것 하나에만 표시함',R,MARK,"for (const reading of [...readings].slice(0, 1)) reading.outdated = true;"),
('마지막 읽는 것 하나에만 표시함',R,MARK,"for (const reading of [...readings].slice(-1)) reading.outdated = true;"),
('하나라도 읽는 중이면 나머지도 다시 읽지 않음',R,"reading.queryHash === queryHash && ","queryHash !== '' && "),
('다시 읽지 않음',R,INV,""),
('읽지 않는 것을 취소하지 않음(시안)',R,CAN,""),
('읽는 중인 것까지 모두 취소함',R,"cancelQueries(notReading)","cancelQueries({ queryKey: rootKey })"),
('실패한 결과는 버리지 않음(시안)',R,LOOP,LOOP.replace("while (reading.outdated)","while (reading.outdated && answer.status === 'fulfilled')")),
('성공한 결과는 버리지 않음',R,LOOP,LOOP.replace("while (reading.outdated)","while (reading.outdated && answer.status === 'rejected')")),
('실패하면 바뀌지 않았어도 바로 또 읽음',R,LOOP,LOOP.replace("while (reading.outdated)","while (reading.outdated || (answer.status === 'rejected' && !(reading as any).again && ((reading as any).again = true)))")),
('실패를 삼킴',R,"        if (answer.status === 'rejected') throw answer.reason;\n        return answer.value;","        return (answer as PromiseFulfilledResult<T>).value;"),
('표시를 지우지 않음',R,"          reading.outdated = false;\n",""),
('답을 받은 뒤에 표시를 지움',R,"          reading.outdated = false;\n          [answer] = await Promise.allSettled([request()]);\n","          [answer] = await Promise.allSettled([request()]);\n          reading.outdated = false;\n"),
('한 번만 더 읽음',R,LOOP,"        [answer] = await Promise.allSettled([request()]);\n        signal.throwIfAborted();\n        if (reading.outdated) [answer] = await Promise.allSettled([request()]);\n        signal.throwIfAborted();\n"),
('떠난 뒤에도 더 읽음',R,"          signal.throwIfAborted();\n",""),
('떠난 뒤에는 다 읽고서야 멈춤',R,"          signal.throwIfAborted();\n        } while (reading.outdated);\n","        } while (reading.outdated);\n        signal.throwIfAborted();\n"),
('인사이트만 옛 방식',I,CALL,OLD%(': rootKey',': rootKey')),
('프로젝트 집계만 옛 방식',S,CALL,OLD%('','')),
('인사이트가 읽는 중임을 알리지 않음',I,"return reads.read(queryKey, combined, () => transport.insights({ today, days }, combined));","return transport.insights({ today, days }, combined);"),
('프로젝트 집계가 읽는 중임을 알리지 않음',S,"await reads.read(queryKey, combined, () => transport.summaries(combined))","await transport.summaries(combined)"),
('인사이트가 화면의 신호를 넘기지 않음',I,"reads.read(queryKey, combined,","reads.read(queryKey, signal,"),
('프로젝트 집계가 조회의 신호를 넘기지 않음',S,"reads.read(queryKey, combined,","reads.read(queryKey, signal,"),
('인사이트가 기간을 가리지 않음',I,"reads.read(queryKey, combined,","reads.read(rootKey, combined,"),
('인사이트: 세션을 끝낸 뒤에도 무효화',I,"if (!signal.aborted) reads","reads"),
('프로젝트 집계: 세션을 끝낸 뒤에도 무효화',S,"if (!signal.aborted) reads","reads"),
]
part,parts=int(sys.argv[1]),int(sys.argv[2])
cmd='cd apps/web && timeout 150 ./node_modules/.bin/vitest run src/entities/task src/features/insights 2>&1'
for i,(n,p,a,b) in enumerate(M):
    if i%parts!=part: continue
    s=open(p).read(); assert s.count(a)==1,(n,s.count(a)); open(p,'w').write(s.replace(a,b,1))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True); open(p,'w').write(s)
    f=sorted({l.strip()[5:200] for l in r.stdout.splitlines() if l.strip().startswith('FAIL')})
    print('잡음' if r.returncode else '살아남음',n,'|',len(f),'|',' ## '.join(x.split(' > ')[-1] for x in f[:4]) or (r.stdout[-300:] if r.returncode else ''),flush=True)
