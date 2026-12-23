import subprocess, sys, re
exec(open('lab/mutants.py').read())
name,shard,of=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]); M,cmd=SUITES[name]
for i,(n,f,a,b) in enumerate([('기준','package.json','','')]+M):
    if i%of!=shard: continue
    s=open(f).read()
    if i:
        if a not in s: print('MISS',n,flush=True); continue
        t=s.replace(a,b,1)
        if n.startswith('서버를 켠 뒤'): t=t.replace("logger.info('server_started'","await assertRedisCredentials(config.redisUrl, { logger });\nlogger.info('server_started'",1)
        if n=='새 계정에만 걸기': t=t.replace('        connection limit ${sql.lit(APP_LOGIN_CONNECTION_LIMIT)}\n','',1)
        open(f,'w').write(t)
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True); o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr); open(f,'w').write(s)
    fails=re.findall(r'(?:FAIL|\(fail\)|×)\s+(.{0,140})',o)+re.findall(r'(\S+\(\d+,\d+\): error .{0,120})',o)
    summ=re.findall(r'(Tests .*|\d+ (?:pass|fail)$)',o,re.M)
    print(f'[{n}] exit {r.returncode} {summ} {list(dict.fromkeys(fails))[:4]}',flush=True)
    if i==0 and r.returncode: print(o[-4000:],flush=True)
