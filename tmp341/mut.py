import subprocess, sys
Y='apps/bff/src/modules/task/adapters/sql/sync-reader.ts'
K,N=map(int,sys.argv[1].split('/')) if sys.argv[1]!='check' else (0,1)
SRC=open(Y).read()
RT="      const tasks = await new SqlTaskReader(trx).listRange(input);\n"
RP="      const projects = await new SqlProjectReader(trx).listByUser(input.userId);\n"
RC="      const cursor = await currentSyncSeq(trx, input.userId);\n"
RET="      return { tasks, projects, cursor };\n    });\n"
R0="    return this.inOneSnapshot(async (trx) => {\n"
RANGE=R0+RT+RP+RC+RET
SP="      const projects = await new SqlProjectReader(trx).listByUser(userId);\n"
SC="      const cursor = await currentSyncSeq(trx, userId);\n"
SNAP0=R0+"      const store = new SqlTaskReader(trx);\n"
CP="      const prunedSeq = await prunedSyncSeq(trx, userId);\n"
CT="      const tasks = await new SqlTaskReader(trx).changesSince(window);\n"
CJ="      const projects = await new SqlProjectReader(trx).changesSince(window);\n"
CHG="  changes({ userId, cursor, limit }: ListChangesInput) {\n"+R0
LVL=".setIsolationLevel('repeatable read')"
IN="    return this.db.transaction()"+LVL+".execute(read);\n"
def par(t,p,c): return f"      const [tasks, projects, cursor] = await Promise.all([new SqlTaskReader({t}).listRange(input), new SqlProjectReader({p}).listByUser(input.userId), currentSyncSeq({c}, input.userId)]);\n"
ONE="""      const { rows } = await sql<any>`with t as (select id, project_id, title, date, start_at, duration_min, status, version from tasks where user_id = ${input.userId} and deleted_at is null and date between ${input.from} and ${input.to} order by date, start_at), p as (select id, name, color from projects where user_id = ${input.userId} and deleted_at is null order by position, id) select (select coalesce(json_agg(t), '[]') from t) as tasks, (select coalesce(json_agg(p), '[]') from p) as projects, coalesce((select seq from sync_counters where user_id = ${input.userId}), 0)::int as cursor`.execute(trx);\n      return rows[0];\n    });\n"""
IMP=("import type { Kysely, Transaction } from 'kysely';","import { type Kysely, sql, type Transaction } from 'kysely';")
NOTX="    return (async (read: any) => read(this.db))(async (trx: any) => {\n"
RCTX="    return this.db.transaction().execute(async (trx) => {\n"
CATCH=[
 ('range: 커서를 트랜잭션 전에 밖에서',[(RANGE,"    return currentSyncSeq(this.db, input.userId).then((cursor) => this.inOneSnapshot(async (trx) => {\n"+RT+RP+"      return { tasks, projects, cursor };\n    }));\n")]),
 ('range: 업무 / 프로젝트+커서 둘로 나눔',[(RANGE,"    return this.inOneSnapshot((trx) => new SqlTaskReader(trx).listRange(input)).then((tasks) => this.inOneSnapshot(async (trx) => {\n"+RP+RC+"      return { tasks, projects, cursor };\n    }));\n")]),
 ('range: 쿼리마다 제 RR 트랜잭션',[(RANGE,"    return (async () => {\n      const tasks = await this.inOneSnapshot((trx) => new SqlTaskReader(trx).listRange(input));\n      const projects = await this.inOneSnapshot((trx) => new SqlProjectReader(trx).listByUser(input.userId));\n      const cursor = await this.inOneSnapshot((trx) => currentSyncSeq(trx, input.userId));\n      return { tasks, projects, cursor };\n    })();\n")]),
 ('range: 격리 수준만 낮춤',[(RANGE,RCTX+RT+RP+RC+RET)]),
 ('snapshot: 커서를 트랜잭션 전에 밖에서',[(SNAP0,"    return currentSyncSeq(this.db, userId).then((cursor) => this.inOneSnapshot(async (trx) => {\n      const store = new SqlTaskReader(trx);\n"),(SP+SC+RET,SP+"      return { tasks, projects, cursor };\n    }));\n")]),
 ('snapshot: 업무 / 프로젝트+커서 둘로 나눔',[(SP+SC+RET,"      return tasks;\n    }).then((tasks) => this.inOneSnapshot(async (trx) => {\n"+SP+SC+"      return { tasks, projects, cursor };\n    }));\n")]),
 ('snapshot: project 범위만 격리 수준을 낮춤',[(SNAP0,"    const run = (read: any): Promise<any> => scope.kind === 'project' ? this.db.transaction().execute(read) : this.inOneSnapshot(read);\n    return run(async (trx: any) => {\n      const store = new SqlTaskReader(trx);\n")]),
 ('changes: 정리 seq만 앞 트랜잭션에서',[(CHG,CHG.replace(R0,"    return this.inOneSnapshot((trx) => prunedSyncSeq(trx, userId)).then((prunedSeq) => this.inOneSnapshot(async (trx) => {\n")),(CP,""),("hasMore: pageEnd !== undefined };\n    });","hasMore: pageEnd !== undefined };\n    }));")]),
 ('changes: limit이 있을 때만 격리 수준을 낮춤',[(CHG,CHG.replace(R0,"    const run = (read: any): Promise<any> => limit === undefined ? this.inOneSnapshot(read) : this.db.transaction().execute(read);\n    return run(async (trx: any) => {\n"))]),
 ('changes: 데이터만 READ COMMITTED 트랜잭션',[(CT+CJ,"      const { tasks, projects } = await this.db.transaction().execute(async (second) => ({ tasks: await new SqlTaskReader(second).changesSince(window), projects: await new SqlProjectReader(second).changesSince(window) }));\n")]),
]
PAR=[
 ('range: 세 읽기를 저마다 다른 연결로 한꺼번에',[(RANGE,NOTX+par('this.db','this.db','this.db')+RET)]),
 ('range: READ COMMITTED 안에서 한꺼번에',[(RANGE,RCTX+par('trx','trx','trx')+RET)]),
 ('range: RR에서 한꺼번에, 커서만 다른 연결',[(RANGE,R0+par('trx','trx','this.db')+RET)]),
 ('changes: 데이터 둘을 다른 연결로 한꺼번에',[(CT+CJ,"      const [tasks, projects] = await Promise.all([new SqlTaskReader(this.db).changesSince(window), new SqlProjectReader(this.db).changesSince(window)]);\n")]),
 ('snapshot: 프로젝트와 커서를 다른 연결로 한꺼번에',[(SP+SC,"      const [projects, cursor] = await Promise.all([new SqlProjectReader(this.db).listByUser(userId), currentSyncSeq(this.db, userId)]);\n")]),
] + [
 ('range: 저마다 제 RR 트랜잭션으로 한꺼번에',[(RANGE,"    return Promise.all([this.inOneSnapshot((trx) => new SqlTaskReader(trx).listRange(input)), this.inOneSnapshot((trx) => new SqlProjectReader(trx).listByUser(input.userId)), this.inOneSnapshot((trx) => currentSyncSeq(trx, input.userId))]).then(([tasks, projects, cursor]) => ({ tasks, projects, cursor }));\n  }\n".replace("  }\n",""))]),
 ('range: 밖에서 읽는 커서를 맨 먼저 보냄',[(RANGE,R0+"      const [cursor, tasks, projects] = await Promise.all([currentSyncSeq(this.db, input.userId), new SqlTaskReader(trx).listRange(input), new SqlProjectReader(trx).listByUser(input.userId)]);\n"+RET)]),
 ('range: 한 연결이지만 트랜잭션 없이 한꺼번에',[(RANGE,"    return this.db.connection().execute(async (trx: any) => {\n"+par('trx','trx','trx')+RET)]),
 ('snapshot: 업무와 나머지를 다른 연결로 한꺼번에',[(SP+SC,"      const [projects, cursor] = await Promise.all([new SqlProjectReader(trx).listByUser(userId), currentSyncSeq(this.db, userId)]);\n")]),
 ('changes: 격리 수준 없이 데이터 둘을 한꺼번에',[(CHG,CHG.replace(R0,RCTX)),(CT+CJ,"      const [tasks, projects] = await Promise.all([new SqlTaskReader(trx).changesSince(window), new SqlProjectReader(trx).changesSince(window)]);\n")]),
]
SAME=[
 ('바꾸지 않음',[]),
 ('range: RR 안에서 한꺼번에',[(RANGE,R0+par('trx','trx','trx')+RET)]),
 ('changes: RR 안에서 데이터 둘을 한꺼번에',[(CT+CJ,"      const [tasks, projects] = await Promise.all([new SqlTaskReader(trx).changesSince(window), new SqlProjectReader(trx).changesSince(window)]);\n")]),
 ('range: 쿼리 하나로 합침(RR)',[IMP,(RANGE,R0+ONE)]),
 ('range: 쿼리 하나로 합침(트랜잭션 없이)',[IMP,(RANGE,NOTX+ONE)]),
 ('첫 문장으로 select 1',[IMP,(IN,IN.replace('execute(read)','execute(async (trx) => {\n      await sql`select 1`.execute(trx);\n      return read(trx);\n    })'))]),
 ('첫 문장으로 set local statement_timeout',[IMP,(IN,IN.replace('execute(read)','execute(async (trx) => {\n      await sql`set local statement_timeout = 5000`.execute(trx);\n      return read(trx);\n    })'))]),
 ('격리 수준을 set transaction으로',[IMP,(IN,IN.replace(LVL,'').replace('execute(read)','execute(async (trx) => {\n      await sql`set transaction isolation level repeatable read`.execute(trx);\n      return read(trx);\n    })'))]),
]
i=-1
for kind,g in (('잡아야 함',CATCH),('한꺼번에(잡아야 함)',PAR),('통과해야 함',SAME)):
    for name,edits in g:
        i+=1
        if i%N!=K: continue
        out=SRC
        for o,n in edits:
            assert out.count(o)==1,(name,o,out.count(o)); out=out.replace(o,n)
        if sys.argv[1]=='check': continue
        open(Y,'w').write(out)
        try:
            for rep in range(3 if kind.startswith('한') else 1):
                r=subprocess.run('cd apps/bff && NO_COLOR=1 timeout 60 bun test src/modules/task/adapters/sql/sync-reader.test.ts 2>&1',shell=True,capture_output=True,text=True)
                f=[l.split(':')[0].removeprefix('(fail) ') for l in r.stdout.splitlines() if l.startswith('(fail)')]
                ran=[l.strip() for l in r.stdout.splitlines() if l.strip().endswith((' pass',' fail'))]
                e=sorted({l.strip()[:120] for l in r.stdout.splitlines() if l.strip().startswith(('error:','TypeError','ReferenceError','SyntaxError'))})
                print(f"## {kind} | {'실패' if r.returncode else '통과'} | {name} | {ran} | {f} | {e}",flush=True)
        finally: open(Y,'w').write(SRC)
if sys.argv[1]=='check': print('ok',i+1)
