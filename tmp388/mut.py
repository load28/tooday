import subprocess,sys,os
root=sys.argv[1]; full=len(sys.argv)>2
P='apps/bff/src/platform/'
A,S,L=P+'sse-seat.ts',P+'sse-slots.ts',P+'connection-limiter.ts'
K="isCounted = await (isCounted ? slots.renew(slot, maxPerUser) : claim());"
C="    if (!isCounted) lease.close();\n"
R="if #otherLeaseIds > 0 then return 0 end\n"
F="if not isSeated and redis.call('ZCARD', slotsKey) >= tonumber(max) then return 0 end"
LV="        if (hasLeft) return;\n        hasLeft = true;"
M=[
('바꾸지 않은 대조',A,C,C),
('핑 때 안 닫음',A,C,''),
('확인 못 한 자리를 다시 안 잡음',A,K,"if (!isCounted) return;\n    isCounted = await slots.renew(slot, maxPerUser);"),
('확인 못 한 자리를 연장으로만',A,K,"isCounted = await slots.renew(slot, maxPerUser);"),
('늘 다시 잡음',A,K,"isCounted = await claim();"),
('떠난 뒤에도 앉음',A,"if (!hasLeft) lastCheck","lastCheck"),
('반납이 앞선 확인을 안 기다림',A,"lastCheck.then(() => slots.release(slot))","slots.release(slot)"),
('확인이 실패하면 반납 안 함',A,"checkSeat().catch(() => {});","checkSeat();"),
('놓을 때 확인된 자리만 반납',A,LV,LV+"\n        if (!isCounted) return;"),
('두 번 반납',A,LV,"        hasLeft = true;"),
('이 Pod의 자리만 놓음',A,"lastCheck.then(() => slots.release(slot))","lastCheck"),
('다시 잡을 때 안 알림',A,"    isCounted = await (isCounted ? slots.renew(slot, maxPerUser) : claim());","    isCounted = isCounted ? await slots.renew(slot, maxPerUser) : (await slots.acquire(slot, maxPerUser)).held;"),
('Redis가 답하지 않으면 닫음',A,"checkSeat().catch(() => {});","checkSeat().catch(() => lease.close());"),
('닫지 않고 자리만 놓음',A,"lease.close();","lease.release();"),
('연장이 잃은 자리를 안 올림',S,R+"return sit()","if not isSeated then return 0 end\nreturn sit()"),
('연장이 잃은 자리를 이어 간다고만 답함',S,R+"return sit()",R+"if not isSeated then return 1 end\nreturn sit()"),
('뒤의 자리를 안 봄',S,R,''),
('자기 자리가 있으면 뒤의 자리를 안 봄',S,R,"if #otherLeaseIds > 0 and not isSeated then return 0 end\n"),
('상한을 안 봄',S,F,''),
('앉아 있어도 상한을 봄',S,F,"if redis.call('ZCARD', slotsKey) >= tonumber(max) then return 0 end"),
('상한을 하나 넘김',S,">= tonumber(max) then return 0 end","> tonumber(max) then return 0 end"),
('만료된 자리를 셈',S,"redis.call('ZREMRANGEBYSCORE', slotsKey, '-inf', now)\n",''),
('자기 임대도 빼앗은 것으로 침',S,"if held ~= member and string.sub","if string.sub"),
('다른 연결의 임대도 앞자리로 침',S,"if held ~= member and string.sub(held, 1, #connectionPrefix) == connectionPrefix then","if held ~= member then"),
('올린 자리의 만료를 안 잡음',S,"  redis.call('PEXPIRE', slotsKey, ttlMs)\n",''),
('연장이 만료를 안 미룸',S,R+"return sit()",R+"if isSeated then return 1 end\nreturn sit()"),
('연장이 앞자리를 지움',S,R+"return sit()","for _, leaseId in ipairs(otherLeaseIds) do redis.call('ZREM', slotsKey, connectionPrefix .. leaseId) end\nreturn sit()"),
('잡기가 앞자리를 안 지움',S,"for _, leaseId in ipairs(otherLeaseIds) do redis.call('ZREM', slotsKey, connectionPrefix .. leaseId) end\n",''),
('close가 자리를 안 놓음',L,"        closeEach([state]);","        state.abort?.();"),
('close가 스트림을 안 닫음',L,"        closeEach([state]);","        release();"),
]
T='src/platform/sse-seat.test.ts src/platform/sse-slots.test.ts src/platform/connection-limiter.test.ts'+(' src/auth-abuse.test.ts src/multi-instance.test.ts' if full else '')
k,t=map(int,(sys.argv[2] if full else '0/1').split('/'))
for i,(n,f,o,w) in enumerate(M):
    if i%t!=k: continue
    p=os.path.join(root,f); src=open(p).read()
    if src.count(o)!=1: print('## [mut] 못 찾음',n,src.count(o)); continue
    open(p,'w').write(src.replace(o,w))
    try: r=subprocess.run(f'cd {root}/apps/bff && NO_COLOR=1 timeout 120 bun {"" if full else "--no-install"} test {T}',shell=True,capture_output=True,text=True)
    finally: open(p,'w').write(src)
    out=r.stdout+r.stderr; bad=sorted({l.strip()[7:80] for l in out.splitlines() if l.startswith('(fail)')})
    print(f"## [mut] {'잡음' if r.returncode else '통과'} | {n} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
