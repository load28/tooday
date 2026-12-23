import subprocess,sys,re
kind,shard,of=sys.argv[1],int(sys.argv[2]),int(sys.argv[3])
R='apps/bff/src/modules/task/create-replay.ts';S='apps/bff/src/modules/task/adapters/sql.ts';M='apps/bff/src/modules/task/adapters/memory.ts'
P='notFound: DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND';T='notFound: DOMAIN_ERROR_CODES.TASK_NOT_FOUND'
D="{ userId: existing.user_id, deleted: existing.deleted_at !== null },\n            { userId, "
ME="assertReplayable(existing, { userId, "
bff=[('규칙: 지워진 것을 안 봄',R,' || created.deleted',''),('규칙: 남의 것을 안 봄',R,'created.userId !== userId || ',''),('규칙: 둘 다일 때만 거절',R,'userId || created','userId && created'),('규칙: 거꾸로(산 것을 거절)',R,'|| created.deleted','|| !created.deleted')]
for n,k,o,tb in(('업무',T,P,'tasks'),('프로젝트',P,T,'projects')):
    bff+=[(f'sql {n}: 지워진 것을 안 봄',S,D+k,D.replace('existing.deleted_at !== null','false')+k),
    (f'sql {n}: 남의 것을 안 봄',S,D+k,D.replace('existing.user_id','userId').replace('{ userId: userId','{ userId')+k),
    (f'sql {n}: 코드가 뒤바뀜',S,D+k,D+o),
    (f'sql {n}: 한도를 먼저 셈',S,f"      if (id !== undefined) {{\n        const existing = await trx\n          .selectFrom('{tb}')",f"      await assertBelowQuota(trx, '{tb}', userId, this.quota);\n      if (id !== undefined) {{\n        const existing = await trx\n          .selectFrom('{tb}')"),
    (f'sql {n}: 지워진 행을 없는 것으로 봄',S,f"          .selectFrom('{tb}')\n          .select([{'...TASK_COLUMNS' if tb=='tasks' else chr(39)+'id'+chr(39)}",None),
    (f'메모리 {n}: 검사 없음',M,f"      {ME}{k} }});\n",''),
    (f'메모리 {n}: 지워진 것을 안 봄',M,ME+k,"assertReplayable({ ...existing, deleted: false }, { userId, "+k),
    (f'메모리 {n}: 남의 것을 안 봄',M,ME+k,"assertReplayable({ ...existing, userId }, { userId, "+k),
    (f'메모리 {n}: 코드가 뒤바뀜',M,ME+k,ME+o),
    (f'메모리 {n}: 거절하며 seq를 씀',M,ME+k,"if (existing.deleted) this.counter.next(userId);\n      "+ME+k)]
bff+=[('메모리 업무: 한도를 먼저 셈',M,None,'Task'),('메모리 프로젝트: 한도를 먼저 셈',M,None,'Project'),('메모리 업무: 지워진 id로 새로 만듦',M,None,'revive'),
('sql 업무: 보낸 값으로 답함',S,"          return toTask(existing);","          return toTask({ ...existing, title });"),
('메모리 업무: 보낸 값으로 답함',M,"      return toTask(existing);","      return { ...toTask(existing), title };")]
C='apps/web/src/entities/task/commands.ts';I='apps/web/src/app/idempotent-retry.ts'
web=[('404도 다시 보냄',I,'status >= 500','status >= 404'),('한 번만 보냄',I,'attempts = 3','attempts = 1'),
('업무: 보내기 전에 넣음',C,"        // T066: 클라이언트 ID","        await deps.applyTask({ ...input, id: input.id ?? '', projectId: input.projectId ?? null, status: 'todo', version: 1 });\n        // T066: 클라이언트 ID"),
('업무: 실패해도 보낸 값을 넣음',C,"id: input.id ?? crypto.randomUUID() }, signal);\n        check();\n        await deps.confirmTask(task);","id: input.id ?? crypto.randomUUID() }, signal).catch(async (error) => {\n          await deps.applyTask({ ...input, id: input.id ?? '', projectId: null, status: 'todo', version: 1 });\n          throw error;\n        });\n        check();\n        await deps.confirmTask(task);"),
('업무: 실패를 성공으로 답함',C,"await transport.create({ ...input, id: input.id ?? crypto.randomUUID() }, signal);","await transport.create({ ...input, id: input.id ?? crypto.randomUUID() }, signal).catch(() => ({ task: { ...input, id: input.id ?? '', projectId: null, status: 'todo' as const, version: 1 } }));"),
('업무: 넣지 않음',C,"        await deps.confirmTask(task);\n",""),
('업무: id를 새로 지음',C,"transport.create({ ...input, id: input.id ?? crypto","transport.create({ ...input, id: crypto"),
('프로젝트: 보내기 전에 넣음',C,"        const { project, syncSeq } =","        await deps.confirmProject({ ...input, id: input.id ?? '' }, 1);\n        const { project, syncSeq } ="),
('프로젝트: 실패를 성공으로 답함',C,"await transport.createProject({ ...input, id: input.id ?? crypto.randomUUID() }, signal);","await transport.createProject({ ...input, id: input.id ?? crypto.randomUUID() }, signal).catch(() => ({ project: { ...input, id: input.id ?? '' }, syncSeq: 1 }));"),
('프로젝트: 넣지 않음',C,"        await deps.confirmProject(project, syncSeq);\n",""),
]
def apply(s,a,b):
    if a is None:
        if b=='revive':
            i=s.index('class InMemoryTaskStore');a="    if (existing) {";j=s.index(a,i);return s[:j]+"    if (existing && !(existing.deleted && existing.userId === userId)) {"+s[j+len(a):]
        i=s.index(f'class InMemory{b}Store');q="    assertBelowQuota(this.byId.values(), userId, this.quota);\n";e="    const existing = id === undefined";j=s.index(e,i);k=s.index(q,j)
        return s[:j]+q+s[j:k]+s[k+len(q):]
    assert s.count(a)==1,(a,s.count(a))
    if b is None:
        i=s.index(a);w="          .where('id', '=', id)\n";j=s.index(w,i);return s[:j]+w+"          .where('deleted_at', 'is', null)\n"+s[j+len(w):]
    return s.replace(a,b)
items=bff if kind=='bff' else web
cmd="cd apps/bff && bun test src/modules/task/adapters/adapters.test.ts src/app.test.ts" if kind=='bff' else "cd apps/web && ../../node_modules/.bin/vitest run src/app/create-replay.test.ts"
def run():
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True);o=r.stdout+r.stderr
    f=re.findall(r'^\(fail\) (.*?)(?: \[.*)?$',o,re.M) or sorted(set(re.findall(r'^\s*(?:FAIL|×)\s+(.*)$',o,re.M)))
    return r.returncode,f,o
if '--dry' in sys.argv:
    for n,p,a,b in items: s=open(p).read(); assert apply(s,a,b)!=s,n
    print('dry ok',len(items)); sys.exit()
c,f,o=run(); print('BASE',c,f,o[-400:] if c else '',flush=True)
for n,p,a,b in items[shard::of]:
    s=open(p).read(); open(p,'w').write(apply(s,a,b))
    try: c,f,o=run()
    finally: open(p,'w').write(s)
    print('CAUGHT' if c else 'SURVIVED','|',n,'|',len(f),'|',' ;; '.join(f[:4]) if f else o[-300:] if c else '',flush=True)
