import subprocess,re
I='apps/bff/src/index.ts';T='apps/bff/src/modules/task/adapters/';W='apps/bff/src/platform/db/user-write-turns.test.ts';P='apps/bff/src/platform/db/postgres.ts'
IT='new SqlTaskStore(db, config.quotas)';IP='new SqlProjectStore(db, config.quotas)'
def names(f,a,b): return [(f,f"Pick<UserQuotas, '{a}'>",f"Pick<UserQuotas, '{b}'>"),(f,f'this.quotas.{a}',f'this.quotas.{b}')]
def dbt(f): return [(f,'protected override readonly db: RequestDatabase','protected override readonly db: Kysely<DatabaseSchema>')]
t,p='tasksPerUser','projectsPerUser'
QT=['src/modules/task','src/task.test.ts','src/index.test.ts','src/platform/config']
M=[
('기준(변이 없음)',[],QT+['src/platform/db/user-write-turns.test.ts']),
('조립 두 상한을 숫자로 바꿔 넘김',[(I,IT,'new SqlTaskStore(db, config.quotas.projectsPerUser)'),(I,IP,'new SqlProjectStore(db, config.quotas.tasksPerUser)')],QT),
('조립 config 전체를 넘김',[(I,IT,'new SqlTaskStore(db, config)')],QT),
('조립 새 객체로 바꿔 담음(문서의 한계)',[(I,IT,'new SqlTaskStore(db, { tasksPerUser: config.quotas.projectsPerUser })'),(I,IP,'new SqlProjectStore(db, { projectsPerUser: config.quotas.tasksPerUser })')],None),
]
for k in('sql','memory'):
  M+=[(f'{k} 업무가 다른 이름을 읽음',[(T+k+'/tasks.ts','this.quotas.'+t,'this.quotas.'+p)],QT),
  (f'{k} 프로젝트가 다른 이름을 읽음',[(T+k+'/projects.ts','this.quotas.'+p,'this.quotas.'+t)],QT),
  (f'{k} 업무가 Pick까지 바꿈',names(T+k+'/tasks.ts',t,p),QT),
  (f'{k} 프로젝트가 Pick까지 바꿈',names(T+k+'/projects.ts',p,t),QT)]
D='DEFAULT_USER_QUOTAS)).not'
M+=[
('expect-error 지시문을 지우면 나는 오류',[(W,'    // @ts-expect-error\n','')],'types'),
('sql 업무의 db 타입을 넓힘',dbt(T+'sql/tasks.ts'),'types'),
('sql 프로젝트의 db 타입을 넓힘',dbt(T+'sql/projects.ts'),'types'),
('userWriteTurns를 선택으로',[(P,'readonly userWriteTurns: UserTurns','readonly userWriteTurns?: UserTurns')],'types'),
('위와 같고 상한은 예전처럼 1',[(P,'readonly userWriteTurns: UserTurns','readonly userWriteTurns?: UserTurns'),(W,D,'1)).not')],'types'),
]
for n,v in(('jwtSecret','config.jwtSecret'),('emailHashSecret','config.emailHashSecret'),('빈 문자열',"''")):
  M.append((f'준비 점검 주소를 {n}(으)로',[(I,'createPostgresReadinessDatabase({\n  url: config.databaseUrl','createPostgresReadinessDatabase({\n  url: '+v)],['src/index.test.ts']))
def sh(c,to=900):
  try: r=subprocess.run(c,shell=True,capture_output=True,text=True,timeout=to,cwd='apps/bff'); return r.returncode,re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
  except subprocess.TimeoutExpired: return 124,'timeout'
import sys
want=[int(x) for x in sys.argv[1].split(",")]
for n,es,ts in [M[i] for i in want]:
  subprocess.run('git checkout -q -- apps',shell=True)
  for f,a,b in es:
    s=open(f).read(); assert a in s,(n,f,a); open(f,'w').write(s.replace(a,b))
  c,o=sh('bun run typecheck'); errs=[l for l in o.splitlines() if 'error TS' in l]
  print(f'## {n}: 타입 {"통과" if c==0 else "오류 "+str(len(errs))}',flush=True)
  for l in errs[:4]: print('   ',l[:230])
  if c==0 and ts!='types':
    c,o=sh('NO_COLOR=1 bun test '+(' '.join(ts) if ts else 'src'))
    print('    테스트',c,re.findall(r'^ *\d+ (?:pass|fail|skip)',o,re.M),flush=True)
    for l in re.findall(r'^\(fail\).*',o,re.M)[:8]: print('     ',l[:170])
subprocess.run('git checkout -q -- apps',shell=True)
