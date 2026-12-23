import subprocess,re
R='apps/bff/src/modules/task/create-replay.ts';S='apps/bff/src/modules/task/adapters/sql.ts';M='apps/bff/src/modules/task/adapters/memory.ts'
def call(p,code):
    s=open(p).read(); i=s.index('notFound: DOMAIN_ERROR_CODES.'+code); j=s.rindex('assertReplayable(',0,i)
    c='existing.user_id === userId || existing.deleted_at === null' if p==S else 'existing.userId === userId || !existing.deleted'
    return s[:j]+f'if ({c}) '+s[j:]
rs=open(R).read(); q='created.userId !== userId || created.deleted'; assert rs.count(q)==1
items=[('규칙: 남의 것이면서 지워진 것만 답함',R,rs.replace(q,'(created.userId !== userId) !== created.deleted'))]
for n,p in(('sql',S),('메모리',M)):
    for k,c in(('업무','TASK_NOT_FOUND'),('프로젝트','PROJECT_NOT_FOUND')): items.append((f'{n} {k}: 남의 지워진 행은 검사 안 함',p,call(p,c)))
def run():
    r=subprocess.run('cd apps/bff && bun test src/modules/task/adapters/adapters.test.ts src/app.test.ts',shell=True,capture_output=True,text=True);o=r.stdout+r.stderr
    return r.returncode,sorted(set(re.findall(r'^\(fail\) (.*?)(?: \[.*)?$',o,re.M))),re.findall(r'^ *\d+ (?:pass|fail)$',o,re.M),o
c,f,t,o=run(); print('BASE',c,f,t,o[-600:] if c else '',flush=True)
for n,p,new in items:
    old=open(p).read(); open(p,'w').write(new); c,f,t,o=run(); open(p,'w').write(old)
    print('CAUGHT' if c else 'SURVIVED','|',n,'|',len(f),'|',' ;; '.join(f),t,flush=True)
