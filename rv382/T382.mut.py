L='apps/bff/src/platform/connection-limiter.ts';S='apps/bff/src/platform/sse-slots.ts';Q='apps/bff/src/platform/sse-seat.ts';E='apps/bff/src/sync-events.ts';W='apps/web/src/app/task-events.ts'
TEST='(cd apps/web; vitest run src/app/task-events.test.ts src/app/account-changed.test.ts) && cd apps/bff && bun test src/platform/connection-limiter.test.ts src/platform/sse-slots.test.ts src/auth-abuse.test.ts src/multi-instance.test.ts src/sse-shutdown.test.ts'
MUTANTS=[('바꾸지 않음',L,'let released = false;','let released = false;'),
('Pod 안만 고침: Redis는 안 갈음',S,"if string.sub(held, 1, #connectionPrefix) == connectionPrefix then","if false then"),
('Redis만 고침: Pod 안은 안 갈음',L,'if (previous) closeEach([previous]);',''),
('앞의 연결을 안 닫고 자리만 뺏음',L,'if (previous) closeEach([previous]);','previous?.release();'),
('상한부터 보고 갈음',L,"    if (previous) closeEach([previous]);\n    if (this.count(key) >= this.maxPerKey) return null;","    if (this.count(key) >= this.maxPerKey) return null;\n    if (previous) closeEach([previous]);"),
('놓은 자리의 반납이 새 자리를 지움(Pod)',L,'      if (released) return;\n',''),
('임대를 안 가려 옛 반납이 새 자리를 지움(Redis)',S,'${connectionPrefixOf(slot)}${slot.leaseId}','${connectionPrefixOf(slot)}'),
('앞자리만 같은 다른 연결도 지움',S,'`${connectionId}:`','connectionId'),
('연장이 없는 자리를 만듦',S,"'XX', ",''),
('BFF가 밝힌 id를 안 씀',E,'stated !== undefined && isEntityId(stated) ? stated : crypto.randomUUID()','crypto.randomUUID()'),
('형식을 안 봄',E,'stated !== undefined && isEntityId(stated)','stated !== undefined'),
('안 밝히면 모두 한 연결',E,'? stated : crypto.randomUUID()',"? stated : 'none'"),
('웹이 붙을 때마다 새 id',W,'new EventSource(address,','new EventSource(accountUrl(SYNC_EVENTS_PATH, userId, { [SYNC_CONNECTION_PARAM]: crypto.randomUUID() }),'),
('웹이 id를 안 밝힘',W,'accountUrl(SYNC_EVENTS_PATH, userId, { [SYNC_CONNECTION_PARAM]: crypto.randomUUID() })','accountUrl(SYNC_EVENTS_PATH, userId)'),
('웹의 구독이 모두 같은 id',W,'crypto.randomUUID()',"'0b9f0f0e-7c1f-4c5e-9d43-0d5c7f1f2a10'"),
]

MUTANTS+=[('이미 끊긴 요청도 자리를 잡음',E,'    if (c.req.raw.signal.aborted) return c.body(null);\n',''),
('닫기만 하고 자리는 안 놓음',L,'if (previous) closeEach([previous]);','previous?.abort?.();'),
('Redis의 자리에 연결 id를 안 넘김',Q,'const slot: SseSlot = { userId, connectionId,','const slot: SseSlot = { userId, connectionId: crypto.randomUUID(),'),
('Pod의 자리에 연결 id를 안 넘김',Q,'connections.tryAcquire(userId, connectionId)','connections.tryAcquire(userId, crypto.randomUUID())'),
('갈음이 사용자를 안 가림(Pod)',L,'this.leases.get(key)?.get(connectionId)','[...this.leases.values()].map((held) => held.get(connectionId)).find(Boolean)'),
('앞자리를 지운 뒤 상한을 안 봄(Redis)',S,'>= tonumber(max)','>= tonumber(max) + 1'),
]

MUTANTS+=[('R 상한이 찼을 때만 갈음(Pod)',L,'if (previous) closeEach([previous]);','if (previous && this.count(key) >= this.maxPerKey) closeEach([previous]);'),
('R 상한이 찼을 때만 갈음(Redis)',S,'  if string.sub(held, 1, #connectionPrefix) == connectionPrefix then',"  if redis.call('ZCARD', slotsKey) >= tonumber(max) and string.sub(held, 1, #connectionPrefix) == connectionPrefix then"),
('R 연장이 임대를 안 가림',S,"      member: memberOf(slot),\n      ttlMs","      member: connectionPrefixOf(slot),\n      ttlMs"),
('R 합계 상한에 걸려도 Pod의 자리를 안 놓음',Q,'      lease.release();\n      return','      return'),
('R 이미 끊긴 요청 확인을 자리 뒤로',E,"    if (c.req.raw.signal.aborted) return c.body(null);\n    const taken = await takeSseSeat({\n      userId,\n      connectionId: connectionIdOf(c),\n      maxPerUser: config.sseMaxConnectionsPerUser,\n      connections,\n      slots,\n      logger,\n    });\n","    const taken = await takeSseSeat({\n      userId,\n      connectionId: connectionIdOf(c),\n      maxPerUser: config.sseMaxConnectionsPerUser,\n      connections,\n      slots,\n      logger,\n    });\n    if (c.req.raw.signal.aborted) return c.body(null);\n"),
]
MUTANTS=[MUTANTS[0]]*0+MUTANTS
