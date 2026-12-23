import subprocess,sys,re
S='apps/bff/src/modules/task/adapters/sql/';C,P,T=S+'create-row.ts',S+'projects.ts',S+'tasks.ts'
F='    const existing = id === undefined ? undefined : await find(trx, id);\n'
Q='    await assertBelowQuota(trx, table, userId, quota);\n'
L='    const last = await lastPosition(trx, table, userId);\n'
N='    const seq = await issueSeq();\n'
A='      assertReplayable({ userId: existing.user_id, deleted: existing.deleted_at !== null }, { userId, notFound });\n'
X='    if (!inserted) throw new DomainError(notFound);\n'
R='    return inserted;\n'
K="          .onConflict((conflict) => conflict.column('id').doNothing())\n"
M=[]
for t in ('tasks','projects'):
    o='projects' if t=='tasks' else 'tasks'; W=T if t=='tasks' else P; c=f"table === '{t}'"
    M+=[(t,'쿼터를 재시도보다 먼저',C,F,f'    if ({c}) await assertBelowQuota(trx, table, userId, quota);\n'+F),
    (t,'순번을 재시도보다 먼저 한 번 더',C,F,f'    if ({c}) await issueSeq();\n'+F),
    (t,'순번을 한 번 더(새 행)',C,N,f'    if ({c}) await issueSeq();\n'+N),
    (t,'순번을 쿼터보다 먼저',C,Q+L+N,f'    const early = {c} ? await issueSeq() : 0;\n'+Q+L+f'    const seq = {c} ? early : await issueSeq();\n'),
    (t,'순번을 자리보다 먼저',C,L+N,f'    const early = {c} ? await issueSeq() : 0;\n'+L+f'    const seq = {c} ? early : await issueSeq();\n'),
    (t,'쿼터 없음',C,Q,f'    if ({c} === false) await assertBelowQuota(trx, table, userId, quota);\n'),
    (t,'쿼터를 넣은 뒤에',C,Q+L,f'    if (!({c})) await assertBelowQuota(trx, table, userId, quota);\n'+L,X,X+f'    if ({c}) await assertBelowQuota(trx, table, userId, quota);\n'),
    (t,'다른 표의 쿼터',C,Q,f"    await assertBelowQuota(trx, {c} ? '{o}' : table, userId, quota);\n"),
    (t,'다른 표의 자리',C,L,f"    const last = await lastPosition(trx, {c} ? '{o}' : table, userId);\n"),
    (t,'자리가 늘 처음',C,'orderKeyAfter(last)',f'orderKeyAfter({c} ? null : last)'),
    (t,'재시도를 안 봄',C,'id === undefined ? undefined',f'id === undefined || {c} ? undefined'),
    (t,'주인을 안 봄',C,'userId: existing.user_id, ',f'userId: {c} ? userId : existing.user_id, '),
    (t,'지워진 것을 안 봄',C,'deleted: existing.deleted_at !== null',f'deleted: !({c}) && existing.deleted_at !== null'),
    (t,'겹친 id를 다른 오류로',C,X,f"    if (!inserted) throw {c} ? new Error('겹침') : new DomainError(notFound);\n"),
    (t,'겹친 id를 성공으로',C,X,f'    if (!inserted && !({c})) throw new DomainError(notFound);\n',R,'    return inserted as Row;\n'),
    (t,'준 id를 버림',C,'id: id ?? newId()',f'id: {c} ? newId() : (id ?? newId())'),
    (t,'오류 코드가 다른 표의 것',C,'NOT_FOUND[table]',f"NOT_FOUND[{c} ? '{o}' : table]"),
    (t,'표 이름을 잘못 줌',W,f"table: '{t}'",f"table: '{o}'"),
    (t,'겹침 처리 문장 없음',W,K,''),
    (t,'첫 행 뒤에 붙임',C,".orderBy('position', 'desc')",f".orderBy('position', {c} ? 'asc' : 'desc')"),
    (t,'찾을 때 주인으로 거름',W,"          .where('id', '=', clientId)\n","          .where('id', '=', clientId)\n          .where('user_id', '=', userId)\n"),
    (t,'순번을 0으로 넣음',C,'sync_seq: seq',f'sync_seq: {c} ? 0 : seq')]
k,n=map(int,sys.argv[1].split('/'));only=sys.argv[2] if len(sys.argv)>2 else ''
for i,m in enumerate(M):
    if (only and only not in m[1]) or i%n!=k: continue
    src=open(m[2]).read();new=src
    for a,b in zip(m[3::2],m[4::2]):
        assert new.count(a)==1,(m[0],m[1],a,new.count(a)); new=new.replace(a,b)
    open(m[2],'w').write(new)
    r=subprocess.run('cd apps/bff && NO_COLOR=1 bun test src/modules/task src/platform/db/user-write-turns.test.ts',shell=True,capture_output=True,text=True,timeout=240)
    out=r.stdout+r.stderr;bad=sorted({re.sub(r' \[[\d.]+ms\]','',l.strip())[7:] for l in out.splitlines() if l.startswith('(fail)')})
    print(f"## {'잡음' if r.returncode else '살아남음'} | {m[0]} | {m[1]} | {len(bad)} | {' // '.join(b[-110:] for b in bad[:3])}",flush=True)
    open(m[2],'w').write(src)
