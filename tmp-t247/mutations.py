import re, subprocess, sys
T='packages/shared/src/task.ts'; A='packages/shared/src/auth.ts'; C='packages/shared/src/account.ts'; X='packages/shared/src/text.ts'
W='apps/bff/src/trpc/request-text.test.ts'; R='apps/bff/src/modules/task/router.ts'
MSG="저장할 수 없는 글자(U+0000)가 들어 있습니다"
def sub(path, old, new, count=1):
    s=open(path).read(); assert old in s,(path,old); open(path,'w').write(s.replace(old,new,count))
def text(body): open(X,'w').write("import * as v from 'valibot';\n\nexport const storableTextSchema = "+body+";\n")
ST='storableTextSchema'; TITLE='const taskTitleRequestSchema = v.pipe(storableTextSchema,'
LATE="v.string(), v.trim(), v.excludes('\\u0000', '"+MSG+"')"
EMAIL='  email: v.pipe(storableTextSchema, v.trim(), v.email()'; LOGIN='  email: v.pipe(storableTextSchema, v.trim(), v.minLength(1)'
NAME='  name: v.pipe(storableTextSchema, v.trim()'
UPD='  title: v.optional(taskTitleRequestSchema)'; CRE='  title: taskTitleRequestSchema'
RAW='v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(TASK_TITLE_MAX_LENGTH))'
M={
'00-none': lambda: None,
'10d-late-login-email': lambda: sub(A,LOGIN,'  email: v.pipe('+LATE+', v.minLength(1)'),
}
shard,total=int(sys.argv[1]),int(sys.argv[2])
def run(cwd,files):
    p=subprocess.run(['bun','test',*files],cwd=cwd,capture_output=True,text=True,timeout=300)
    out=p.stdout+p.stderr
    names=[re.sub(r' \[[\d.]+m?s\]$','',l)[7:].replace('\0','<NUL>') for l in out.splitlines() if l.startswith('(fail)')]
    if p.returncode and not names: names=['EXIT %d: '%p.returncode+out[-600:]]
    return names
for i,(name,mutate) in enumerate(M.items()):
    if i%total!=shard: continue
    subprocess.run(['git','checkout','-q','--','apps','packages'],check=True)
    mutate()
    s=run('packages/shared',['src']); w=run('apps/bff',['src/trpc/request-text.test.ts']); a=run('apps/bff',['src/app.test.ts'])
    n=len(s)+len(w)+len(a)
    print(f"== {name}: {'CAUGHT' if n else 'SURVIVED'} shared={len(s)} walk={len(w)} app={len(a)}",flush=True)
    for k,v in (('shared',s),('walk',w),('app',a)):
        for x in v[:4]: print(f'   [{k}] {x}')
subprocess.run(['git','checkout','-q','--','apps','packages'],check=True)
