import subprocess, re, time
C='src/platform/redis/credentials.ts'; I='src/index.ts'
call="await assertRedisCredentials(config.redisUrl, { logger });\n"
M=[
('base',I,[]),
('부르지 않기',I,[(call,'')]),
('기다리지 않기',I,[(call,call.replace('await','void'))]),
('서버를 켠 뒤 server_started 전에 확인',I,[(call,''),("logger.info('server_started'",call+"logger.info('server_started'")]),
('server_started 뒤에 확인',I,[(call,''),('const shutdown = createShutdown',call+'const shutdown = createShutdown')]),
('기다리지 않고 시작해 서버를 켠 뒤에 결과를 봄',I,[(call,call.replace('await','const checked =')),("logger.info('server_started'","await checked;\nlogger.info('server_started'")]),
('다른 연결을 연 뒤, 서버를 켜기 전에 확인',I,[(call,''),('const server = Bun.serve(',call+'const server = Bun.serve(')]),
('모든 실패를 거절로',C,[('REJECTION_PREFIXES.some((prefix) => message.startsWith(prefix))','message')]),
('상한을 30초로',C,[('= 5_000','= 30_000')]),
]
for n,f,rs in M:
    o=open(f).read(); s=o
    for x,y in rs:
        assert x in s,n
        s=s.replace(x,y,1)
    open(f,'w').write(s); t0=time.time()
    r=subprocess.run(['bun','test','src/index.test.ts','-t','T263'],capture_output=True,text=True); t=r.stdout+r.stderr
    open(f,'w').write(o)
    print(n,'| exit',r.returncode,'pass',re.findall(r'(\d+) pass',t),'fail',[x[-50:] for x in re.findall(r'\(fail\) (.*?) \[',t)],f'{time.time()-t0:.0f}s',flush=True)
    if n=='base' or 'server_started 전에' in n: print(t,flush=True)
