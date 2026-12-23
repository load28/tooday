import subprocess,sys
B='apps/bff/src/'; F=B+'platform/db/user-write-turns.ts'; S=B+'platform/db/sync.ts'; P=B+'platform/db/postgres.ts'; Q=B+'modules/task/adapters/sql.ts'
def sh(cmd):
    p=subprocess.run(['bash','-c',cmd],cwd='apps/bff',capture_output=True,text=True); return p.returncode,p.stdout+p.stderr
T='bun test src/platform/db/user-write-turns.test.ts src/modules/task/adapters/adapters.test.ts'; TY='bunx tsc --noEmit'
BY="{ userCount: 0, run: <R,>(_u: string, w: () => Promise<R>) => w() }"
SQ="  return withUserSyncLock(db, userId, async (trx, issueSeq) => fn(trx, await issueSeq()));"
OLD=[(S,'return db.userWriteTurns.run(userId, () =>\n','return ((_u: string, w: () => Promise<T>) => w())(userId, () =>\n')]
muts=[
 ('옛 코드(줄 없음)',OLD,T),
 ('절반: 수정과 삭제는 줄을 안 섬',[(S,SQ,SQ.replace('(db,','({ transaction: () => db.transaction(), userWriteTurns: '+BY+' } as never,'))],T),
 ('절반: 프로젝트 생성은 줄을 안 섬',[(Q,'withUserSyncLock(this.db','withUserSyncLock({ transaction: () => this.db.transaction(), userWriteTurns: '+BY+' } as never')],T),
 ('절반: 업무 생성은 줄을 안 섬',[(Q,'@2withUserSyncLock(this.db','withUserSyncLock({ transaction: () => this.db.transaction(), userWriteTurns: '+BY+' } as never')],T),
 ('절반: 연결을 빌린 뒤에 줄을 섬',[(S,'''  return db.userWriteTurns.run(userId, () =>
    db.transaction().execute(async (trx) => {
      await sql`select pg_advisory_xact_lock(hashtext(${userId}))`.execute(trx);
      return fn(trx, () => nextSyncSeq(trx, userId));
    }),
  );''','''  return db.transaction().execute((trx) =>
    db.userWriteTurns.run(userId, async () => {
      await sql`select pg_advisory_xact_lock(hashtext(${userId}))`.execute(trx);
      return fn(trx, () => nextSyncSeq(trx, userId));
    }),
  );''')],T),
 ('한 사용자가 둘까지',[(F,'concurrency: 1','concurrency: 2')],T),
 ('모든 사용자가 한 줄',[(F,'turns.get(userId)',"turns.get('')"),(F,'turns.set(userId, turn)',"turns.set('', turn)"),(F,'turns.delete(userId)',"turns.delete('')")],T),
 ('부를 때마다 새 줄',[(F,'turns.set(userId, turn);','')],T),
 ('거절을 도메인 오류로 안 바꿈',[(F,'if (error instanceof SemaphoreRejectedError) throw new DomainError(DOMAIN_ERROR_CODES.SERVER_BUSY);','')],T),
 ('모든 실패를 SERVER_BUSY로',[(F,'if (error instanceof SemaphoreRejectedError) throw','if (error) throw')],T),
 ('도는 중에 줄을 버림',[(F,'if (turn.activeCount === 0) turns.delete','turns.delete')],T),
 ('빈 줄을 버리지 않음',[(F,'if (turn.activeCount === 0) turns.delete(userId);','')],T),
 ('기다리는 수를 0으로',[(F,'queueLimit: Number.POSITIVE_INFINITY','queueLimit: 0')],T),
 ('상한을 무시(60초)',[(F,'maxWaitMs });','maxWaitMs: 60_000 });')],T),
 ('상한을 10초로 고정',[(P,'maxWaitMs: options.timeouts.statementTimeoutMs','maxWaitMs: 10_000')],T),
 ('상한을 연결 상한에서',[(P,'maxWaitMs: options.timeouts.statementTimeoutMs','maxWaitMs: options.timeouts.connectTimeoutMs')],T),
 ('상한을 응답 상한에서',[(P,'maxWaitMs: options.timeouts.statementTimeoutMs','maxWaitMs: options.timeouts.queryResponseTimeoutMs')],T),
 ('DB 잠금을 뺌',[(S,'      await sql`select pg_advisory_xact_lock(hashtext(${userId}))`.execute(trx);\n','')],T),
 ('타입: 줄을 안 붙임',[(P,'return Object.assign(db, { userWriteTurns: createUserWriteTurns({ maxWaitMs: options.timeouts.statementTimeoutMs }) });','return db;')],TY),
 ('타입: 업무 저장소가 줄 없는 DB도 받음',[(Q,'@2protected override readonly db: RequestDatabase','protected override readonly db: Kysely<DatabaseSchema>')],TY),
 ('타입: 프로젝트 저장소가 줄 없는 DB도 받음',[(Q,'protected override readonly db: RequestDatabase','protected override readonly db: Kysely<DatabaseSchema>')],TY),
]
caught=0
for name,edits,cmd in muts:
    olds={}
    for path,a,b in edits:
        cur=open(path).read(); olds.setdefault(path,cur)
        nth=1
        if a.startswith('@2'): nth=2; a=a[2:]
        assert cur.count(a)>=nth,(name,path,a)
        i=-1
        for _ in range(nth): i=cur.index(a,i+1)
        open(path,'w').write(cur[:i]+b+cur[i+len(a):])
    code,out=sh(cmd)
    for p,s in olds.items(): open(p,'w').write(s)
    fails=[l for l in out.splitlines() if l.startswith('(fail)') or 'error TS' in l]
    caught+=code!=0
    print(('CAUGHT ' if code else 'SURVIVED ')+name,'|',len(fails),'|',' ## '.join(f[:150] for f in fails[:3]) or out[-300:],flush=True)
print(f'RESULT mutations {caught}/{len(muts)}')
