from harness import *
F=B+'testing.ts'
T=bff(['src/app.test.ts','src/app.security.test.ts','src/auth-abuse.test.ts','src/auth-cookie-prefix.test.ts','src/multi-instance.test.ts','src/password-policy.test.ts','src/resource-protection.test.ts','src/change-password.test.ts'])
run([
 ('userReader가 다른 저장소',[(F,'userReader: users,','userReader: new InMemoryUserStore(),')],T),
 ('taskSync가 다른 업무 저장소',[(F,'new InMemoryTaskSyncReader(tasks, projects)','new InMemoryTaskSyncReader(new InMemoryTaskStore(counter, 1), projects)')],T),
 ('taskSync가 다른 프로젝트 저장소',[(F,'new InMemoryTaskSyncReader(tasks, projects)','new InMemoryTaskSyncReader(tasks, new InMemoryProjectStore(counter, 1))')],T),
 ('seq 카운터가 따로',[(F,'new InMemoryProjectStore(counter,','new InMemoryProjectStore(new InMemorySyncCounter(),')],T),
 ('업무 한도를 안 넘김',[(F,'new InMemoryTaskStore(counter, config.quotas.tasksPerUser)','new InMemoryTaskStore(counter)')],T),
 ('프로젝트 한도를 안 넘김',[(F,'new InMemoryProjectStore(counter, config.quotas.projectsPerUser)','new InMemoryProjectStore(counter)')],T),
 ('받은 사용자 저장소를 버림',[(F,'    users,\n','    users: new InMemoryUserStore(),\n')],T),
 ('넘긴 의존이 기본값에 덮임',[(F,"    ...deps,\n  });","  });"),(F,"  return createApp({\n    accessTokens","  return createApp({\n    ...deps,\n    accessTokens")],T),
 ('액세스 수명을 안 넘김',[(F,'ttlMs: config.accessTtlMs','ttlMs: 60_000')],T),
 ('저장소를 빠뜨리면 타입 오류',[(B+'password-policy.test.ts','testApp({ config, ...stores })','testApp({ config })')],TYPE),
 ('users만 바꾸고 userReader를 빠뜨리면 타입 오류',[(B+'password-policy.test.ts','testApp({ config, ...stores })','testApp({ config, users: stores.users })')],TYPE),
 ('갱신 유휴 수명을 안 넘김',[(F,'idleTtlMs: config.refreshIdleTtlMs','idleTtlMs: 3_600_000')],T),
 ('갱신 절대 수명을 안 넘김',[(F,'absoluteTtlMs: config.refreshAbsoluteTtlMs','absoluteTtlMs: 3_600_000')],T),
 ('한도 저장소가 둘',[(F,'open: limiter','open: new MemoryRateLimiter()')],T),
 ('기본 로거를 뺌',[(F,'    logger: silentLogger,\n','')],T),
 ('app.test의 setup에 users만 넘기면 타입 오류',[(B+'app.test.ts','setup({}, { readiness })',"setup({}, { readiness, users: memoryStores(testConfig()).users })")],TYPE),
 ('app.test의 setupSql에 users만 넘기면 타입 오류',[(B+'app.test.ts','setupSql({}, { logger })',"setupSql({}, { logger, users: memoryStores(testConfig()).users })")],TYPE),
])
