import subprocess,sys,re
A='apps/bff/src/modules/task/adapters/'; S,M=A+'sql/',A+'memory/'; P='apps/bff/src/platform/db/sync.ts'
T='tombstones.ts'
L=[
('원본',[(S+T,'return { tasks, projects };','return { tasks, projects };')]),
('D sql 정리 seq 뒤로 감',[(S+T,'greatest(u.sync_pruned_seq, m.max_seq)','m.max_seq')]),
('D mem 정리 seq 남의 것도 덮음',[(M+'database.ts','this.prunedSeqs.set(userId, Math.max(this.prunedSyncSeq(userId), seq));','for (const id of [...this.syncSeqs.keys()]) this.prunedSeqs.set(id, Math.max(this.prunedSyncSeq(id), seq));')]),
('D sql 프로젝트 기준 시각',[(S+T,'and p.deleted_at < ${deletedBefore}','')]),
('D sql 끝낸 업무만 가리킴',[(S+T,'and x.deleted_at is null',"and x.deleted_at is null and x.status <> 'done'")]),
('N mem 정리 seq를 지금 seq까지 올림',[(M+T,'this.db.raisePrunedSyncSeq(userId, syncSeq)','this.db.raisePrunedSyncSeq(userId, this.db.currentSyncSeq(userId))')]),
('N sql 정리 seq를 지금 seq까지 올림',[(S+T,'greatest(u.sync_pruned_seq, m.max_seq)','(select c.seq from sync_counters c where c.user_id = u.id)')]),
('N sql 프로젝트 정리만 seq를 안 올림',[(S+T,'where u.id = m.user_id',"where u.id = m.user_id and ${table} = 'tasks'")]),
('N mem 프로젝트 정리만 seq를 안 올림',[(M+T,'this.db.raisePrunedSyncSeq(userId, syncSeq);','if (rows !== this.db.tables.projects) this.db.raisePrunedSyncSeq(userId, syncSeq);')]),
('N sql 업무 정리만 seq를 안 올림',[(S+T,'where u.id = m.user_id',"where u.id = m.user_id and ${table} = 'projects'")]),
('N mem 업무 정리만 seq를 안 올림',[(M+T,'this.db.raisePrunedSyncSeq(userId, syncSeq);','if (rows !== this.db.tables.tasks) this.db.raisePrunedSyncSeq(userId, syncSeq);')]),
('N sql 상한을 두 표가 나눠 씀',[(S+T,'order by p.deleted_at\n        limit ${limit}','order by p.deleted_at\n        limit ${limit - tasks}')]),
('N mem 상한을 두 표가 나눠 씀',[(M+T,'pickTombstones(projects, input)','pickTombstones(projects, { ...input, limit: input.limit - removedTasks })')]),
('N sql 참조를 상한 뒤에 거름(메모리와 같게)',[(S+T,'''        select p.id from projects p join users u on u.id = p.user_id
        where p.deleted_at is not null and p.deleted_at < ${deletedBefore}
          and not exists''','''        select p.id from projects p join users u on u.id = p.user_id
        where p.id in (select q.id from projects q where q.deleted_at is not null and q.deleted_at < ${deletedBefore} order by q.deleted_at limit ${limit})
          and not exists''')]),
('N mem 참조를 상한 앞에 거름(SQL과 같게)',[(M+T,'const orphans = pickTombstones(projects, input).filter((project) => !referenced.has(project.id));','const orphans = pickTombstones(new Map([...projects].filter(([id]) => !referenced.has(id))), input);')]),
('N sql 사용자 순서로 먼저 고름',[(S+T,'order by t.deleted_at\n','order by t.user_id, t.deleted_at\n')]),
('N sql 쿼터: 프로젝트만 지운 것도 셈',[(S+'create-row.ts',"    .where('deleted_at', 'is', null)\n    .executeTakeFirstOrThrow","    .$if(table === 'tasks', (qb) => qb.where('deleted_at', 'is', null))\n    .executeTakeFirstOrThrow")]),
('N mem 쿼터보다 참조를 먼저 봄',[(M+'create-row.ts',"  if (liveRowsOf(rows, userId).length >= quota) throw new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED);\n  assertReferences?.();","  assertReferences?.();\n  if (liveRowsOf(rows, userId).length >= quota) throw new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED);")]),
('N 만료: 정리 seq와 같은 커서도 만료',[(P,'cursor < prunedSeq','cursor <= prunedSeq')]),
('N 만료: 하나 덜 봄',[(P,'cursor < prunedSeq','cursor < prunedSeq - 1')]),
]
mode,k,n=sys.argv[1],int(sys.argv[2]),int(sys.argv[3])
if mode=='prop':
    L=[m for m in L if m[0]=='원본' or '지금 seq까지' in m[0]]
    f=A+'prune.test.ts'; s=open(f).read(); a="  it('한 사용자의 것을 정리해도"
    assert s.count(a)==1
    s=s.replace(a,"""  it('지운 것을 다 들은 커서는 그 뒤에 쓰기가 더 있어도 만료되지 않는다 (T366)', async () => {
    const { tasks, taskSync, pruner } = await setup();
    const gone = await tasks.create(TASK_INPUT);
    await tasks.remove({ userId: USER_A, id: gone.id });
    const { cursor } = await taskSync.changes({ userId: USER_A, cursor: 0 });
    const later = await tasks.create(TASK_INPUT);

    expect(await pruner.pruneTombstones(everyTombstone())).toEqual({ tasks: 1, projects: 0 });
    expect((await taskSync.changes({ userId: USER_A, cursor })).tasks.map(({ id }) => id)).toEqual([later.id]);
  });

"""+a); open(f,'w').write(s)
CMD=['bun','test','./src/modules/task','./src/account-deletion-order.test.ts','./src/task-sync.test.ts']
for i,(name,edits) in enumerate(L):
    if i%n!=k: continue
    saved={}
    for f,o,w in edits:
        s=open(f).read(); saved[f]=s
        if s.count(o)!=1: print('## 자리',s.count(o),name)
        open(f,'w').write(s.replace(o,w))
    try: r=subprocess.run(CMD,cwd='apps/bff',capture_output=True,text=True,errors='replace',timeout=600)
    finally:
        for f,s in saved.items(): open(f,'w').write(s)
    out=r.stdout+r.stderr
    print(f"## {'잡음' if r.returncode else '살아남음'}: {name} | {re.findall(r'^ *(\d+) (pass|fail|skip)',out,re.M)}",flush=True)
    for b in sorted({re.sub(r' \[[\d.]+ms\]','',l) for l in out.splitlines() if l.startswith('(fail)')}): print('     ',b,flush=True)
    if r.returncode and '(fail)' not in out: print(out[-1500:],flush=True)
