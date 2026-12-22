import subprocess, re
C='src/platform/redis/credentials.ts'; I='src/index.ts'
rej="message.startsWith('WRONGPASS ') || message.startsWith('NOAUTH ')"
call="await assertRedisCredentials(config.redisUrl, { logger });\n"
M=[
('base',C,'',''),
('Bun의 오류 코드로 가르기',C,'if (isRejection(message))',"if ((error as { code?: string }).code === 'ERR_REDIS_AUTHENTICATION_FAILED')"),
('WRONGPASS 빼기',C,rej,"message.startsWith('NOAUTH ')"),
('NOAUTH 빼기',C,rej,"message.startsWith('WRONGPASS ')"),
('모든 실패를 거절로',C,'if (isRejection(message))','if (message)'),
('거절도 지나가기',C,'if (isRejection(message))','if (false)'),
('다시 붙지 않기',C,'new RedisClient(url)','new RedisClient(url, { autoReconnect: false })'),
('연결을 닫지 않기',C,'client.close();',''),
('이유를 남기지 않고 지나가기',C,"    logger.warn('redis_credentials_unverified', { message });\n",''),
('이유에 주소를 넣기',C,'거절했다: ${message}','거절했다: ${url} ${message}'),
('진입점에서 부르지 않기',I,call,''),
('진입점에서 기다리지 않기',I,call,call.replace('await','void')),
('서버를 켠 뒤에 확인',I,[(call,''),("logger.info('server_started'",call+"logger.info('server_started'")],None),
('서버를 켜고 알린 뒤에 확인',I,[(call,''),('const shutdown = createShutdown',call+'const shutdown = createShutdown')],None),
]
for n,f,a,b in M:
    o=open(f).read(); s=o
    for x,y in (a if isinstance(a,list) else [(a,b)]):
        assert x in s,n
        if x: s=s.replace(x,y,1)
    open(f,'w').write(s)
    r=subprocess.run('bun test src/platform/redis/credentials.test.ts src/index.test.ts',shell=True,capture_output=True,text=True); t=r.stdout+r.stderr
    open(f,'w').write(o)
    print(n,'| pass',re.findall(r'(\d+) pass',t),'fail',re.findall(r'(\d+) fail',t),[x[-60:] for x in re.findall(r'\(fail\) (.*?) \[',t)],flush=True)
