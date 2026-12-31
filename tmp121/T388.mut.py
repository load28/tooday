P='apps/bff/src/platform/'
A,S,L=P+'sse-seat.ts',P+'sse-slots.ts',P+'connection-limiter.ts'
TEST='cd apps/bff && NO_COLOR=1 bun test src/platform/sse-seat.test.ts src/platform/sse-slots.test.ts src/platform/connection-limiter.test.ts src/auth-abuse.test.ts src/multi-instance.test.ts'
K="isCounted = await (isCounted ? slots.renew(slot, maxPerUser) : claim());"
C="    if (!isCounted) lease.close();\n"
R="if not isSeated and #otherLeaseIds > 0 then return 0 end\n"
F="if not isSeated and redis.call('ZCARD', slotsKey) >= tonumber(max) then return 0 end"
MUTANTS=[
('핑 때 안 닫음',A,C,''),
('확인 못 한 자리를 다시 안 잡음',A,K,"if (!isCounted) return;\n    isCounted = await slots.renew(slot, maxPerUser);"),
('확인 못 한 자리를 연장으로만',A,K,"isCounted = await slots.renew(slot, maxPerUser);"),
('늘 다시 잡음(알림 놓친 앞이 뒤를 뺏음)',A,K,"isCounted = await claim();"),
('떠난 뒤에도 앉음',A,"    if (hasLeft) return;\n    isCounted","    isCounted"),
('놓을 때 확인된 자리만 반납',A,"        if (hasLeft) return;\n        hasLeft = true;","        if (hasLeft) return;\n        hasLeft = true;\n        if (!isCounted) return;"),
('두 번 반납',A,"        if (hasLeft) return;\n        hasLeft = true;","        hasLeft = true;"),
('다시 잡을 때 안 알림',A,"    for (const leaseId of takenOverLeaseIds) takeovers.publishSeatTaken({ userId, leaseId });\n    return held;","    if (!hasLeft && isCounted) for (const leaseId of takenOverLeaseIds) takeovers.publishSeatTaken({ userId, leaseId });\n    return held;"),
('Redis가 답하지 않으면 닫음',A,"        keepSeat().catch(() => {});","        keepSeat().catch(() => lease.close());"),
('닫지 않고 자리만 놓음',A,"lease.close();","lease.release();"),
('연장이 잃은 자리를 안 올림',S,R+"return sit()","if not isSeated then return 0 end\nreturn sit()"),
('연장이 잃은 자리를 이어 간다고만 답함',S,R+"return sit()",R+"if not isSeated then return 1 end\nreturn sit()"),
('뒤의 자리를 안 봄',S,R,''),
('앉아 있어도 뒤의 자리가 있으면 물러남',S,R,"if #otherLeaseIds > 0 then return 0 end\n"),
('상한을 안 봄',S,F,''),
('앉아 있어도 상한을 봄',S,F,"if redis.call('ZCARD', slotsKey) >= tonumber(max) then return 0 end"),
('상한을 하나 넘김',S,">= tonumber(max) then return 0 end","> tonumber(max) then return 0 end"),
('만료된 자리를 셈',S,"redis.call('ZREMRANGEBYSCORE', slotsKey, '-inf', now)\n",''),
('자기 임대도 빼앗은 것으로 침',S,"if held ~= member and string.sub","if string.sub"),
('올린 자리의 만료를 안 잡음',S,"  redis.call('PEXPIRE', slotsKey, ttlMs)\n",''),
('연장이 앞자리를 지움',S,R+"return sit()","for _, leaseId in ipairs(otherLeaseIds) do redis.call('ZREM', slotsKey, connectionPrefix .. leaseId) end\nreturn sit()"),
('close가 자리를 안 놓음',L,"        closeEach([state]);","        state.abort?.();"),
('close가 스트림을 안 닫음',L,"        closeEach([state]);","        release();"),
]
