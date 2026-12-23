import re,subprocess
E='apps/web/src/entities/task/'
M=[('거절도 다시 시도함',E+'aggregate-retry.ts',"!(error instanceof AccountChangedError)","error !== undefined"),
('거절되면 미룬 것을 버림',E+'aggregate-reads.ts',"const result = await request();","const result = await request().catch((error) => { if (error.name === 'AccountChangedError') reading.outdated = false; throw error; });"),
('실패하면 바뀌지 않았어도 또 읽음',E+'aggregate-reads.ts',"const result = await request();","const result = await request().catch((error) => { reading.outdated = true; throw error; });"),
('미룬 것을 다시 읽지 않음',E+'aggregate-reads.ts',"if (reading.outdated && !signal.aborted)","if (false)")]
for n,p,a,b in M:
    s=open(p).read(); assert s.count(a)==1,n; open(p,'w').write(s.replace(a,b))
    r=subprocess.run("cd apps/web && timeout 40 ./node_modules/.bin/vitest run src/entities/task/aggregate-retry.test.ts -t '거절' 2>&1",shell=True,capture_output=True,text=True); open(p,'w').write(s)
    o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout); print('잡음' if r.returncode else '살아남음',n,'|',' ## '.join(sorted({l.strip()[-90:] for l in o.splitlines() if l.strip().startswith('FAIL')})),flush=True)
