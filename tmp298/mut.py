import re, subprocess, sys
E='apps/web/src/entities/task/'; R=E+'aggregate-reads.ts'; I=E+'insights.ts'; S=E+'summaries.ts'
OLD="if (signal.aborted) return;\n      void queryClient.cancelQueries({ queryKey%s });\n      void queryClient.invalidateQueries({ queryKey%s }).catch(() => {});"
CALL="if (!signal.aborted) reads.invalidate();"
MARK="for (const reading of readings) reading.outdated = true;"
AGAIN="      if (reading.outdated && !signal.aborted) readAgain({ queryKey, exact: true });\n"
CAN="    void client.cancelQueries(filters);\n"
INV="    void client.invalidateQueries(filters).catch(() => {});\n"
SETTLE="      const [answer] = await Promise.allSettled([request()]);\n      readings.delete(reading);\n"
M=[
('읽는 중에 바뀌어도 더 읽지 않음',R,AGAIN,""),
('실패한 결과는 버리지 않음',R,"if (reading.outdated && !signal","if (reading.outdated && answer.status === 'fulfilled' && !signal"),
('성공한 결과는 버리지 않음',R,"if (reading.outdated && !signal","if (reading.outdated && answer.status === 'rejected' && !signal"),
('바뀌지 않았어도 실패하면 바로 또 읽음',R,"if (reading.outdated && !signal","if ((reading.outdated || answer.status === 'rejected') && !signal"),
('떠났어도 다시 읽게 함(돌아온 읽기를 끊음)',R,"if (reading.outdated && !signal.aborted)","if (reading.outdated)"),
('한 기간이 바뀌었으면 모든 기간을 다시 읽음',R,"readAgain({ queryKey, exact: true })","readAgain({ queryKey: rootKey })"),
('다시 읽을 때 앞의 읽기를 끊지 않음',R,CAN,""),
('다시 읽지 않고 끊기만 함',R,INV,""),
('읽는 중인 것도 취소하고 새로 읽음',R,"=> !isReading(query) }","=> !isReading(query) || true }"),
('끝나도 읽는 중으로 둠',R,"      readings.delete(reading);\n",""),
('다시 읽게 한 뒤에 읽는 중에서 뺌',R,SETTLE+AGAIN,SETTLE.replace("      readings.delete(reading);\n","")+AGAIN+"      readings.delete(reading);\n"),
('성공했을 때만 읽는 중에서 뺌',R,"      readings.delete(reading);\n","      if (answer.status === 'fulfilled') readings.delete(reading);\n"),
('떠난 읽기도 읽는 중으로 봄',R," && !reading.signal.aborted",""),
('바뀐 표시를 남기지 않음',R,"      "+MARK+"\n",""),
('먼저 읽던 것 하나에만 표시함',R,MARK,"for (const reading of [...readings].slice(0, 1)) reading.outdated = true;"),
('마지막 읽는 것 하나에만 표시함',R,MARK,"for (const reading of [...readings].slice(-1)) reading.outdated = true;"),
('하나라도 읽는 중이면 나머지도 다시 읽지 않음',R,"reading.queryHash === queryHash && ","queryHash !== '' && "),
('무효화 때 읽지 않는 것을 다시 읽지 않음',R,"      readAgain({ queryKey: rootKey, predicate: (query) => !isReading(query) });\n",""),
('실패를 삼킴',R,"      if (answer.status === 'rejected') throw answer.reason;\n      return answer.value;","      return (answer as PromiseFulfilledResult<T>).value;"),
('취소를 보지 않고 결과를 돌려줌',R,"      signal.throwIfAborted();\n",""),
('취소를 보기 전에 실패를 던짐',R,"      signal.throwIfAborted();\n      if (answer.status === 'rejected') throw answer.reason;\n","      if (answer.status === 'rejected') throw answer.reason;\n      signal.throwIfAborted();\n"),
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
    out=re.sub(r'\x1b\[[0-9;]*m','',r.stdout); f=sorted({l.strip()[5:260] for l in out.splitlines() if l.strip().startswith('FAIL')})
    print('잡음' if r.returncode else '살아남음',n,'|',len(f),'|',' ## '.join(x.split(' > ')[-1] for x in f[:4]) or (r.stdout[-300:] if r.returncode else ''),flush=True)
