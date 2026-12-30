import shlex,subprocess,sys
F='apps/bff/src/modules/task/adapters/sql/sync-reader.ts';S='apps/bff/src/platform/db/sync.ts'
TEST='cd apps/bff; NO_COLOR=1 bun test src/modules/task/adapters src/task-sync.test.ts src/resource-protection.test.ts src/platform/db/sync.test.ts'
E='      if (cursor >= currentSeq) return { tasks: [], projects: [], cursor: currentSeq, hasMore: false };\n'
L='currentSeq - pageStart <= limit'
SEL=".leftJoin('sync_counters', 'sync_counters.user_id', 'users.id')"
M=[('바꾸지 않음',F,E,E),
('일찍 끝내지 않음',F,E,''),
('같을 때는 일찍 끝내지 않음',F,'cursor >= currentSeq','cursor > currentSeq'),
('앞설 때는 일찍 끝내지 않음',F,'cursor >= currentSeq','cursor === currentSeq'),
('일찍 끝내며 온 커서를 줌',F,'cursor: currentSeq, hasMore: false','cursor, hasMore: false'),
('일찍 끝내며 더 있다고 함',F,'cursor: currentSeq, hasMore: false','cursor: currentSeq, hasMore: true'),
('하나 남아도 끝냄',F,'cursor >= currentSeq','cursor + 1 >= currentSeq'),
('늘 끊을 자리를 물음',F,'limit === undefined || '+L,'limit === undefined'),
('늘 넘지 않는다고 봄',F,'const fitsInPage = limit === undefined || '+L,'const fitsInPage = limit === undefined || limit > 0'),
('경계를 넓힘',F,L,'currentSeq - pageStart <= limit + 1'),
('경계를 좁힘',F,L,'currentSeq - pageStart < limit'),
('남은 수를 온 커서에서 셈',F,L,'currentSeq - cursor <= limit'),
('끊을 자리를 온 커서에서 찾음',F,'cursor: pageStart, count','cursor, count'),
('만료를 안 봄',F,'if (isSyncCursorExpired(cursor, prunedSeq)) {','if (false) {'),
('번호를 트랜잭션 밖에서',F,'await syncSeqs(trx, userId)','await syncSeqs(this.db, userId)'),
('격리 수준을 낮춤',F,"'repeatable read'","'read committed'"),
('끝 번호를 따로 물음',F,'pageEnd ?? currentSeq','pageEnd ?? (await currentSyncSeq(trx, userId))'),
('카운터가 없으면 1',S,'row?.currentSeq ?? 0','row?.currentSeq ?? 1'),
('두 번호를 바꿈',S,"'sync_counters.seq as currentSeq', 'users.sync_pruned_seq as prunedSeq'","'sync_counters.seq as prunedSeq', 'users.sync_pruned_seq as currentSeq'"),
('사용자를 거르지 않음',S,"    .where('users.id', '=', userId)\n",''),
('카운터가 없으면 행도 없음',S,SEL,SEL.replace('left','inner')),
]
k,n=map(int,sys.argv[1].split('/'))
for i,(name,file,old,new) in enumerate(M):
    if i and i%n!=k: continue
    src=open(file).read()
    if src.count(old)!=1: print(f'## [mut] {src.count(old)}번 나옴: {name}',flush=True); continue
    open(file,'w').write(src.replace(old,new))
    r=subprocess.run('timeout -k 5 300 bash -c '+shlex.quote(TEST),shell=True,capture_output=True,text=True,errors='replace')
    open(file,'w').write(src)
    bad=sorted({l.strip()[:140] for l in (r.stdout+r.stderr).splitlines() if '(fail)' in l})
    print(f"## [mut] {'잡음' if r.returncode else '통과'} rc={r.returncode}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
