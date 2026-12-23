import subprocess,re,sys
R='apps/bff/src/modules/task/create-replay.ts';S='apps/bff/src/modules/task/adapters/sql.ts';M='apps/bff/src/modules/task/adapters/memory.ts';RT='apps/bff/src/modules/task/router.ts';C='apps/web/src/entities/task/commands.ts';I='apps/web/src/app/idempotent-retry.ts'
old=lambda p: subprocess.run(['git','show','d622be7:'+p],capture_output=True,text=True,check=True).stdout
def sub(p,a,b,after=None):
    def f():
        s=open(p).read(); i=s.index(after) if after else 0
        j=s.index(a,i); return {p:s[:j]+b+s[j+len(a):]}
    return f
Tk="class SqlTaskStore";Pj="class SqlProjectStore";ID="          .where('id', '=', id)\n          .executeTakeFirst();\n        if (existing)"
WU=ID.replace("          .execute","          .where('user_id', '=', userId)\n          .execute",1)
bff=[('old sql+memory',lambda:{S:old(S),M:old(M)}),('old sql only',lambda:{S:old(S)}),('old memory only',lambda:{M:old(M)}),
('rule: only foreign&deleted-or-mine-deleted flipped',sub(R,"created.userId !== userId || created.deleted","created.userId === userId && created.deleted")),
('rule: deleted returns when foreign',sub(R,"created.userId !== userId || created.deleted","created.userId !== userId && !created.deleted || created.userId === userId && created.deleted")),
('rule: plain Error',sub(R,"new DomainError(notFound)","new Error(notFound)")),
('sql task: lookup scoped to user',sub(S,ID,WU,Tk)),('sql project: lookup scoped to user',sub(S,ID,WU,Pj)),
('sql task: seq before lookup',sub(S,"      if (id !== undefined) {","      await issueSeq();\n      if (id !== undefined) {",Tk)),
('sql task: undelete and answer',sub(S,"          assertReplayable(","          if (existing.user_id === userId && existing.deleted_at) {\n            await trx.updateTable('tasks').set({ deleted_at: null }).where('id', '=', id).execute();\n            return toTask(existing);\n          }\n          assertReplayable(",Tk)),
('sql task: deleted row replays as version 1',sub(S,"          assertReplayable(","          if (existing.user_id === userId && existing.deleted_at) return { ...toTask(existing), version: 1 };\n          assertReplayable(",Tk)),
('sql task: edited row is refused',sub(S,"existing.deleted_at !== null","existing.deleted_at !== null || existing.version > 1",Tk)),
('memory task: edited row is refused',sub(M,"assertReplayable(existing, {","assertReplayable({ ...existing, deleted: existing.version > 1 }, {","class InMemoryTaskStore")),
('sql project: replay syncSeq 0',sub(S,"syncSeq: existing.sync_seq","syncSeq: 0")),
('memory project: replay syncSeq 0',sub(M,"syncSeq: existing.syncSeq","syncSeq: 0")),
('router: create 404 turned into 200 of the input',sub(RT,"await tasks.create({ userId: ctx.userId, ...input });","await tasks.create({ userId: ctx.userId, ...input }).catch(() => ({ ...input, id: input.id ?? '', status: 'todo' as const, version: 1 }));")),
]
web=[('web: retry 404 too',sub(I,"status >= 500","status >= 404")),('web: no retry on lost answer',sub(I,"typeof status !== 'number' || ","typeof status === 'number' && ")),
('web: task 404 shown as success',sub(C,"const { task } = await transport.create({ ...input, id: input.id ?? crypto.randomUUID() }, signal);","const { task } = await transport.create({ ...input, id: input.id ?? crypto.randomUUID() }, signal).catch(() => ({ task: { ...input, projectId: null, id: input.id ?? '', status: 'todo' as const, version: 1 } }));")),
]
kind=sys.argv[1]; items=bff if kind=='bff' else web
if len(sys.argv)>2 and sys.argv[2].isdigit(): items=items[int(sys.argv[2])::4]
cmd="cd apps/bff && bun test src/modules/task/adapters/adapters.test.ts src/app.test.ts" if kind=='bff' else "cd apps/web && bun run test src/app/create-replay.test.ts"
def run():
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True);o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    f=re.findall(r'^\(fail\) (.*?)(?: \[.*)?$',o,re.M) or sorted(set(re.findall(r'^\s*(?:FAIL|×)\s+(.*)$',o,re.M)))
    return r.returncode,f,o
if '--dry' in sys.argv:
    for n,f in items:
        for p,t in f().items(): assert t!=open(p).read(),n
    print('dry ok',len(items)); sys.exit()
c,f,o=run(); print('BASE',c,f,o[-300:],flush=True)
for n,mk in items:
    new=mk(); keep={p:open(p).read() for p in new}
    for p,t in new.items(): open(p,'w').write(t)
    try: c,f,o=run()
    finally:
        for p,t in keep.items(): open(p,'w').write(t)
    print('CAUGHT' if c else 'SURVIVED','|',n,'|',len(f),'|',' ;; '.join(f),'' if f or not c else o[-300:],flush=True)
