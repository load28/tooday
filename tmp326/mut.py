import subprocess,re,sys
S='apps/bff/src/modules/task/adapters/sql/';C,P,T,Y,Z=(S+x+'.ts' for x in('create-row','projects','tasks','sync-reader','tombstones'))
Q='    await assertBelowQuota(trx, table, userId, quota);\n';L='    const last = await lastPosition(trx, table, userId);\n';N='    const seq = await issueSeq();\n'
F='    const existing = id === undefined ? undefined : await find(trx, id);\n'
M=[('순번을 쿼터보다 먼저',C,Q+L+N,N+Q+L),('순번을 자리보다 먼저',C,L+N,N+L),('자리를 쿼터보다 먼저',C,Q+L,L+Q),
('재시도 앞에서 순번 받기',C,F,'    await issueSeq();\n'+F),('쿼터를 재시도보다 먼저',C,F,Q+F),
('지워진 id를 돌려줌',C,'deleted: existing.deleted_at !== null','deleted: false'),('남의 id를 돌려줌',C,'userId: existing.user_id, ','userId, '),
('쿼터 하나 더',C,'>= quota','> quota'),('쿼터가 지운 행도 셈',C,"    .where('deleted_at', 'is', null)\n",''),
('자리에서 지운 행을 뺌',C,"    .orderBy('position', 'desc')","    .where('deleted_at', 'is', null)\n    .orderBy('position', 'desc')"),
('자리를 모든 유저에서',C,"    .where('user_id', '=', userId)\n    .orderBy('position', 'desc')","    .orderBy('position', 'desc')"),
('자리를 앞에서',C,"'desc'","'asc'"),
('업무 find가 자기 것만 봄',T,"          .where('id', '=', clientId)","          .where('id', '=', clientId)\n          .where('user_id', '=', userId)"),
('프로젝트 find가 자기 것만 봄',P,"          .where('id', '=', clientId)","          .where('id', '=', clientId)\n          .where('user_id', '=', userId)"),
('프로젝트 답의 순번',P,'syncSeq: row.sync_seq };\n  }\n}','syncSeq: row.sync_seq + 1 };\n  }\n}'),
('업무 시작 시각',T,'start_at: startAt,\n            dur',"start_at: '09:00',\n            dur"),
('업무 상태',T,"status: 'todo'","status: 'doing'"),
('정리가 살아 있는 참조를 안 봄',Z,"          and not exists (select 1 from tasks x where x.project_id = p.id and x.deleted_at is null)\n",''),
('정리 차례 뒤집기',Z,'order by p.deleted_at','order by p.deleted_at desc'),
('델타에서 프로젝트를 먼저',Y,"      const tasks = await new SqlTaskReader(trx).changesSince(window);\n      const projects = await new SqlProjectReader(trx).changesSince(window);","      const projects = await new SqlProjectReader(trx).changesSince(window);\n      const tasks = await new SqlTaskReader(trx).changesSince(window);")]
def sh(c): 
    r=subprocess.run(c,shell=True,capture_output=True,text=True); return r.returncode,r.stdout+r.stderr
for name,f,a,b in M:
    s=open(f).read(); assert s.count(a)==1,(name,s.count(a)); open(f,'w').write(s.replace(a,b))
    _,o=sh('cd apps/bff && SEEDS=25 NO_COLOR=1 bun test src/tmp326.test.ts'); m=re.search(r'RESULT (.*)',o); r=eval(m[1]) if m else o[-600:]
    c,o2=sh('cd apps/bff && NO_COLOR=1 bun test src/modules/task src/platform/db/user-write-turns.test.ts')
    n=len(re.findall(r'^\(fail\)',o2,re.M))
    print(f"MUT {name} | 문장 {r['otherStatements']} | 답 {r['answersDiffer']} | 남은 행 {r['stateDiffer']} | 있는 테스트 {'잡음 '+str(n) if c else '통과'}" if m else f"MUT {name} | 비교 실패 {r}",flush=True)
    open(f,'w').write(s)
