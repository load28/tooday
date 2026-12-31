P='apps/bff/src/platform/'
L=P+'connection-limiter.ts';S=P+'sse-slots.ts';Q=P+'sse-seat.ts';E='apps/bff/src/sync-events.ts';R=P+'redis-sync-broker.ts'
TEST='cd apps/bff && bun test '+' '.join('src/'+f for f in ['platform/connection-limiter.test.ts','platform/sse-slots.test.ts','platform/redis-sync-broker.test.ts','platform/sync-broker.test.ts','platform/sync-message.test.ts','auth-abuse.test.ts','multi-instance.test.ts','sse-shutdown.test.ts'])
PUB='    for (const leaseId of takenOverLeaseIds) takeovers.publishSeatTaken({ userId, leaseId });\n'
AB='    if (c.req.raw.signal.aborted) return c.body(null);\n'
MUTANTS=[('바꾸지 않음',[(L,'let released = false;','let released = false;')]),
('알리지 않음',[(Q,PUB,'')]),
('못 잡았을 때 알리지 않음',[(Q,PUB,PUB.replace('for','if (held) for',1))]),
('연결 id로 닫음',[(Q,PUB,PUB.replace('{ userId, leaseId }','{ userId, leaseId: connectionId }')),(L,'.filter((state) => state.leaseId === leaseId)','.filter((state) => state === this.leases.get(key)?.get(leaseId))')]),
('사용자의 연결을 모두 닫음',[(L,'.filter((state) => state.leaseId === leaseId)','')]),
('받는 쪽이 듣지 않음',[(E,'  takeovers.onSeatTaken(({ userId, leaseId }) => connections.close(userId, leaseId));\n','')]),
('다른 인스턴스의 알림을 버림',[(R,'        this.local.publishSeatTaken(message);\n','')]),
('다른 인스턴스로 안 보냄',[(R,"    this.publish({ v: 1, origin: this.instanceId, type: 'seat-taken', ...seat });\n",'')]),
('임대 id를 답을 받은 뒤에 넣음',[(Q,'const lease = connections.tryAcquire(userId, slot);',"const entry = { ...slot, leaseId: '' };\n  const lease = connections.tryAcquire(userId, entry);"),(Q,'    holdsSlot = held;\n','    holdsSlot = held;\n    entry.leaseId = slot.leaseId;\n'),(L,'const state: LeaseState = { leaseId,','const entry = arguments[1];\n    const state: LeaseState = { get leaseId() { return entry.leaseId; },')]),
('임대 id 대신 member를 돌려줌',[(S,'string.sub(held, #connectionPrefix + 1)','held')]),
('상한이면 지운 임대를 안 돌려줌',[(S,'return {0, takenOver}','return {0, {}}')]),
('S1: 끊긴 요청을 자리를 잡은 뒤에 봄',[(E,AB,''),(E,"    if ('fullScope' in taken) {",AB.replace('return','{ if (!("fullScope" in taken)) taken.seat.release(); return').replace(';\n','; }\n')+"    if ('fullScope' in taken) {")]),
('S1: 끊긴 요청을 자리를 잡은 뒤에 보고 안 놓음',[(E,AB,''),(E,"    if ('fullScope' in taken) {",AB+"    if ('fullScope' in taken) {")]),
('S2: 상한이 찼을 때만 이어받음',[(S,"  if string.sub(held, 1, #connectionPrefix) == connectionPrefix then","  if redis.call('ZCARD', slotsKey) >= tonumber(max) and string.sub(held, 1, #connectionPrefix) == connectionPrefix then")]),
('Redis는 안 이어받음',[(S,"  if string.sub(held, 1, #connectionPrefix) == connectionPrefix then",'  if false then')]),
('Pod 안은 안 이어받음',[(L,'if (previous) closeEach([previous]);','')]),
('안 닫고 자리만 뺏음',[(L,'if (previous) closeEach([previous]);','previous?.release();')]),
('닫기만 하고 자리는 안 놓음',[(L,'if (previous) closeEach([previous]);','previous?.abort?.();')]),
('상한부터 봄',[(L,"    if (previous) closeEach([previous]);\n    if (this.count(key) >= this.maxPerKey) return null;","    if (this.count(key) >= this.maxPerKey) return null;\n    if (previous) closeEach([previous]);")]),
('앞의 반납이 새 자리를 지움(Pod)',[(L,'      if (released) return;\n','')]),
('앞의 반납이 새 자리를 지움(Redis)',[(S,'${connectionPrefixOf(slot)}${slot.leaseId}','${connectionPrefixOf(slot)}')]),
('앞자리만 같은 id도 지움',[(S,'`${connectionId}:`','connectionId')]),
('연장이 없는 자리를 만듦',[(S,"'XX', ",'')]),
('BFF가 밝힌 id를 안 씀',[(E,'stated !== undefined && isEntityId(stated) ? stated : crypto.randomUUID()','crypto.randomUUID()')]),
('형식을 안 봄',[(E,'stated !== undefined && isEntityId(stated)','stated !== undefined')]),
('안 밝히면 모두 한 연결',[(E,'? stated : crypto.randomUUID()',"? stated : 'none'")]),
('이미 끊긴 요청도 자리를 잡음',[(E,AB,'')]),
('Redis의 자리에 연결 id를 안 넘김',[(Q,'slots.acquire(slot,','slots.acquire({ ...slot, connectionId: crypto.randomUUID() },')]),
('Pod의 자리에 연결 id를 안 넘김',[(Q,'connections.tryAcquire(userId, slot)','connections.tryAcquire(userId, { ...slot, connectionId: crypto.randomUUID() })')]),
('사용자를 안 가림',[(L,'this.leases.get(key)?.get(connectionId)','[...this.leases.values()].map((held) => held.get(connectionId)).find(Boolean)')]),
('Redis의 상한을 하나 넘김',[(S,'>= tonumber(max) then\n  return','>= tonumber(max) + 1 then\n  return')]),
]

MUTANTS+=[('R 이어받은 알림을 세션 폐기로 처리',[(R,'        this.local.publishSeatTaken(message);\n','        this.local.publishSessionsRevoked(message.userId);\n')]),
('R 이 인스턴스에는 안 알림',[(R,'    this.local.publishSeatTaken(seat);\n','')]),
('R 스트림만 닫고 자리는 연결 수에 남김',[(L,'closeEach([...(this.leases.get(key)?.values() ?? [])].filter((state) => state.leaseId === leaseId))','for (const state of this.leases.get(key)?.values() ?? []) if (state.leaseId === leaseId) state.abort?.()')]),
('R 답을 기다리던 연결이 늦게 알아도 안 닫음',[(L,'if (released || this.allClosed)','if (this.allClosed)')]),
]
