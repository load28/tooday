import subprocess, re, sys, time
I='src/index.ts'; C='src/platform/redis/credentials.ts'
call="await assertRedisCredentials(config.redisUrl, { logger });\n"
serve="const server = Bun.serve({"
REJ='인증을 거절하면'
M=[
('base x6 거절 테스트만, CPU 부하',I,[],REJ,6),
('base',I,[],'T263',1),
('127.0.0.1에만 먼저 열기',I,[(call,"Bun.serve({ port: config.port, hostname: '127.0.0.1', fetch: () => new Response() });\n"+call)],REJ,1),
('먼저 열었다가 거절되면 닫기',I,[(call,"const early = Bun.serve({ port: config.port, fetch: () => new Response() });\ntry { "+call.strip()+" } catch (e) { early.stop(true); throw e; }\nearly.stop(true);\n")],REJ,1),
('거절을 기록만 하고 계속',I,[(call,call.replace('{ logger });',"{ logger }).catch((e) => logger.error('redis_rejected', { message: String(e) }));"))],REJ,1),
('거절되면 0으로 끝내기',I,[(call,call.replace('{ logger });',"{ logger }).catch((e) => { logger.error('process_fatal_error', { message: e.message }); process.exit(0); });"))],REJ,1),
('DB 확인보다 먼저',I,[(call,''),('const db = createPostgresDatabase',call+'const db = createPostgresDatabase')],REJ,1),
('첫 Redis 연결을 연 뒤, 첫 로그 전에',I,[(call,''),("logger.info('session_cutoff_cache_ready'",call+"logger.info('session_cutoff_cache_ready'")],REJ,1),
('개발 모드에서만 확인',I,[(call,"if (process.env.NODE_ENV !== 'production') "+call)],REJ,1),
('프로덕션에서만 확인',I,[(call,"if (process.env.NODE_ENV === 'production') "+call)],REJ,1),
('구독과 함께 확인',I,[(call,"const checking = assertRedisCredentials(config.redisUrl, { logger });\n"),("} = await createSyncBroker({ redisUrl: config.redisUrl, logger });","} = (await Promise.all([createSyncBroker({ redisUrl: config.redisUrl, logger }), checking]))[0];")],REJ,1),
]
part=int(sys.argv[1])
burn=[]
for k,(n,f,rs,t,reps) in enumerate(M):
    if k%4!=part: continue
    if 'CPU' in n: burn=[subprocess.Popen(['sh','-c','while :; do :; done']) for _ in range(12)]
    o=open(f).read(); s=o
    for a,b in rs:
        assert a in s,n
        s=s.replace(a,b,1)
    open(f,'w').write(s)
    for _ in range(reps):
        t0=time.time(); r=subprocess.run(['bun','test','src/index.test.ts','-t',t],capture_output=True,text=True); out=r.stdout+r.stderr
        print('RESULT',n,'| exit',r.returncode,'pass',re.findall(r'(\d+) pass',out),'fail',re.findall(r'\(fail\) .*?> (.*?) \[',out),f'{time.time()-t0:.1f}s',flush=True)
        if r.returncode: print(out[-1800:],flush=True)
    open(f,'w').write(o)
    for b in burn: b.kill()
    burn=[]
