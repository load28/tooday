import subprocess,re,sys
F='apps/web/src/entities/task/change-feed.ts'; C='apps/web/src/entities/task/server-cache.ts'
M=[('pull이 조건을 안 보기',F,'    if (!canPull()) return Promise.resolve();\n',''),
('구독보다 먼저 당기기',F,'      unsubscribe = subscribe(pullOrRetry);\n      pullOrRetry();','      pullOrRetry();\n      unsubscribe = subscribe(pullOrRetry);'),
('첫 당기기 실패를 재시도하지 않기',F,'      unsubscribe = subscribe(pullOrRetry);\n      pullOrRetry();','      unsubscribe = subscribe(pullOrRetry);\n      void pull().catch(() => {});'),
('재시도를 한 번만 하기',F,'      pullOrRetry();\n    }, delayMs);','      void pull().catch(() => {});\n    }, delayMs);'),
('끝낼 때 disconnect를 abort보다 먼저',C,'      abort.abort();\n      feed.disconnect();','      feed.disconnect();\n      abort.abort();'),
('집계를 줄 밖에서 부르기',C,'read(() => readPages().finally(refreshOutdatedAggregates))','read(readPages).finally(refreshOutdatedAggregates)'),
('끊을 때 타이머만 남기기',F,'    clearTimeout(retryTimer);\n',''),
('마지막 실패 대신 첫 실패 남기기',F,'    error.set(() => reason);\n    if (retryTimer) return;','    if (retryTimer) return;\n    error.set(() => reason);')]
I,OF=int(sys.argv[1]),int(sys.argv[2])
for k,(n,f,a,b) in enumerate([('기준',F,'capMs: 30_000','capMs: 30_000')]+M):
    if k%OF!=I: continue
    s=open(f).read(); assert s.count(a)==1,(n,s.count(a))
    open(f,'w').write(s.replace(a,b))
    def go(x):
        r=subprocess.run("cd apps/web && timeout 120 bunx --no-install vitest run "+x,shell=True,capture_output=True,text=True)
        return r.returncode,re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    c,o=go("src/entities/task --exclude '**/rv-*'")
    d,w=go("src/entities/task/rv-walk 2>&1")
    open(f,'w').write(s)
    print('MUT',n,'tests='+str(c),'walk='+str(d),re.findall(r'"different":\d+',w),re.findall(r'Tests .*',o)[:1],list(dict.fromkeys(re.findall(r'FAIL\s+src/entities/task/(.{0,110})',o)))[:3],flush=True)
