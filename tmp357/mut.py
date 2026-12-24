import subprocess,sys,os,re
M='apps/bff/src/platform/db/migrations.ts'; T='apps/bff/src/modules/task/adapters/sql/tasks.ts'; C='apps/bff/src/modules/task/adapters/sql/create-row.ts'
NEW='on tasks (user_id, project_id, status, deleted_at)'
up22='''  async up(db: Kysely<unknown>): Promise<void> {
    await sql`drop index concurrently if exists tasks_user_id_project_id_status`.execute(db);
  },'''
MUT=[
('바꾸지 않음(통과해야 함)',M,'tooday_app','tooday_app'),
('인덱스에 deleted_at 없음',M,NEW,'on tasks (user_id, project_id, status)'),
('인덱스에 status 없음',M,NEW,'on tasks (user_id, project_id, deleted_at)'),
('0021을 잠그며 만듦',M,'create index concurrently tasks_user_id_project_id_status_deleted_at','create index tasks_user_id_project_id_status_deleted_at'),
('0021이 남은 INVALID를 지우지 않음',M,'''    await sql`drop index concurrently if exists tasks_user_id_project_id_status_deleted_at`.execute(db);
    await sql`
''','''    await sql`
'''),
('0022가 아무것도 지우지 않음',M,up22,'  async up(): Promise<void> {},'),
('0022가 잠그며 지움',M,up22,up22.replace('index concurrently','index')),
('0022에 if exists 없음',M,up22,up22.replace('if exists ','')),
('집계가 인덱스에 없는 열을 읽음',T,"then(eb.val(1)).end()","then(eb.ref('version')).end()"),
('집계가 지운 업무도 셈',T,'''      .where('deleted_at', 'is', null)
      .where('project_id', 'is not', null)''','''      .where('project_id', 'is not', null)'''),
('집계가 프로젝트 없는 업무도 셈',T,'''      .where('project_id', 'is not', null)
''',''),
('상한 확인이 지운 업무도 셈',C,'''    .where('user_id', '=', userId)
    .where('deleted_at', 'is', null)
    .executeTakeFirstOrThrow()''','''    .where('user_id', '=', userId)
    .executeTakeFirstOrThrow()'''),
('상한 확인이 인덱스에 없는 열을 셈',C,"eb.fn.countAll().as('count')","eb.fn.count('version').as('count')"),
('상한에서 하나 더 허용',C,'Number(count) >= quota','Number(count) > quota'),
]
k,n=map(int,sys.argv[1].split('/'))
run=lambda c:subprocess.run(['bash','-c',c],capture_output=True,text=True,errors='replace')
for i,(name,f,old,new) in enumerate(MUT):
    if i%n!=k: continue
    src=open(f).read(); assert src.count(old)>=1,name
    open(f,'w').write(src.replace(old,new,1) if name!='바꾸지 않음(통과해야 함)' else src)
    run('psql $ADMIN -qc "drop database if exists tooday_test with (force)"')
    tc=run('cd apps/bff && bunx --no-install tsc --noEmit')
    t=run('cd apps/bff && NO_COLOR=1 timeout 400 bun test src')
    out=t.stdout+t.stderr
    bad=sorted(set(re.sub(r' \[[\d.]+ms\]','',l) for l in out.splitlines() if l.startswith('(fail)')))
    print(f"## {name} | 타입 {'통과' if tc.returncode==0 else '실패'} | 테스트 exit {t.returncode} 실패 {len(bad)}",flush=True)
    for b in bad[:12]: print('   ',b)
    if tc.returncode: print(tc.stdout[:400])
    open(f,'w').write(src)
