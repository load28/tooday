import shlex,subprocess,sys
B='apps/bff/src/modules/task/adapters/'; W='apps/web/src/router.tsx'; R='apps/bff/src/modules/task/router.ts'; I='apps/web/src/app/idempotent-retry.ts'
NF='throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);'
OLD="      if (owned.deleted_at !== null) return;\n      const now = new Date();\n      const seq = await issueSeq();"
READ="""      const owned = await trx
        .selectFrom('tasks')
        .select('deleted_at')
        .where('user_id', '=', userId)
        .where('id', '=', id)
        .executeTakeFirst();
"""
SET="deleted_at: now, updated_at: now, sync_seq: seq, version: eb('version', '+', 1)"
M=[
('SQL: 이미 지운 것에도 순번을 씀',B+'sql/tasks.ts',[(OLD,"      const seq = await issueSeq();\n      if (owned.deleted_at !== null) return;\n      const now = new Date();")]),
('SQL: 행을 잠금 밖에서 읽음',B+'sql/tasks.ts',[(READ,""),("    return withUserSyncLock(this.db, userId, async (trx, issueSeq) => {\n","    const owned = await this.db.selectFrom('tasks').select('deleted_at').where('user_id', '=', userId).where('id', '=', id).executeTakeFirst();\n    return withUserSyncLock(this.db, userId, async (trx, issueSeq) => {\n")]),
('SQL: 다시 지우면 지운 시각만 새로 씀',B+'sql/tasks.ts',[("if (owned.deleted_at !== null) return;","if (owned.deleted_at !== null) {\n        await trx.updateTable('tasks').set({ deleted_at: new Date() }).where('id', '=', id).execute();\n        return;\n      }")]),
('SQL: 버전을 안 올림',B+'sql/tasks.ts',[(SET,"deleted_at: now, updated_at: now, sync_seq: seq")]),
('SQL: 지운 행의 순번을 안 바꿈',B+'sql/tasks.ts',[(SET,"deleted_at: now, updated_at: now, version: eb('version', '+', 1)")]),
('SQL: 지워진 남의 것만 성공',B+'sql/tasks.ts',[("        .select('deleted_at')\n        .where('user_id', '=', userId)\n","        .select(['deleted_at', 'user_id'])\n"),("      if (owned.deleted_at !== null) return;\n","      if (owned.deleted_at !== null) return;\n      if (owned.user_id !== userId) "+NF+"\n")]),
('메모리: 지워진 남의 것만 성공',B+'memory.ts',[("    if (record?.userId !== userId) "+NF+"\n    if (record.deleted) return;","    if (record?.deleted) return;\n    if (record?.userId !== userId) "+NF)]),
('메모리: 이미 지운 것에도 순번을 씀',B+'memory.ts',[("    if (record.deleted) return;","    if (record.deleted) {\n      this.counter.next(userId);\n      return;\n    }")]),
('메모리: 다시 지우면 지운 시각만 새로 씀',B+'memory.ts',[("    if (record.deleted) return;","    if (record.deleted) {\n      record.deletedAt = Date.now();\n      return;\n    }")]),
('BFF: 커밋 전에 신호를 보냄',R,[("      await tasks.remove({ userId: ctx.userId, id: input.id });\n      sync.notify(ctx.userId);","      const removing = tasks.remove({ userId: ctx.userId, id: input.id });\n      sync.notify(ctx.userId);\n      await removing;")]),
('웹: 503만 다시 보냄(답을 잃으면 안 보냄)',I,[("return typeof status !== 'number' || status >= 500;","return typeof status === 'number' && status >= 500;")]),
('웹: 답을 잃을 때만 다시 보냄(503은 안 보냄)',I,[("return typeof status !== 'number' || status >= 500;","return typeof status !== 'number';")]),
('웹: 404도 다시 보냄',I,[("status >= 500;","status >= 404;")]),
('웹: 기다리지 않고 바로 다시 보냄',W,[("task.delete.mutate({ id }, { signal }), { signal })","task.delete.mutate({ id }, { signal }), { signal, baseDelayMs: 0 })")]),
]
k,n=map(int,sys.argv[1].split('/'))
if len(sys.argv)>2:
    keep=('잠금 밖에서','지운 시각만')
    M=[m for m in M if any(x in m[0] for x in keep)]
    M.insert(0,('안 고침(통과해야 함)',B+'memory.ts',[('export class InMemoryTaskStore','export class InMemoryTaskStore')]))
BT='cd apps/bff && NO_COLOR=1 bun test src/modules/task src/app.test.ts'; WT='cd apps/web && bunx --no-install vitest run src/router.test.ts src/app/idempotent-retry.test.ts src/app/trpc.test.ts src/app/response-free-errors.test.ts src/app/task-detail-delete.test.tsx --reporter=dot'
for i,(name,file,edits) in enumerate(M):
    if i%n!=k: continue
    src=open(file).read(); s=src
    for a,b in edits:
        if s.count(a)!=1: print(f'## 못 찾음({s.count(a)}): {name}'); break
        s=s.replace(a,b)
    else:
        open(file,'w').write(s)
        r=subprocess.run('timeout -k 5 150 bash -c '+shlex.quote(WT if 'web' in file else BT),shell=True,capture_output=True,text=True); open(file,'w').write(src)
        out=r.stdout+r.stderr; bad=sorted({l.strip()[:170] for l in out.splitlines() if ' FAIL ' in l or '(fail)' in l})
        print(f"## {'잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:2])}",flush=True)
