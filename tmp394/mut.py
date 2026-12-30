import shlex,subprocess,sys
F='apps/bff/src/modules/task/adapters/sql/sync-reader.ts';S='apps/bff/src/platform/db/sync.ts'
TEST='cd apps/bff; NO_COLOR=1 bun test src/modules/task/adapters src/task-sync.test.ts src/resource-protection.test.ts src/platform/db/sync.test.ts'
E='      if (cursor >= currentSeq) return { tasks: [], projects: [], cursor: currentSeq, hasMore: false };\n'
X="      if (isSyncCursorExpired(cursor, prunedSeq)) {\n        throw new DomainError(DOMAIN_ERROR_CODES.SYNC_CURSOR_EXPIRED);\n      }\n"
M=[('바꾸지 않음',F,E,E),
('넘치면 늘 더 있다고 함',F,'hasMore: pageEnd !== undefined','hasMore: !fitsInPage'),
('늘 더 없다고 함',F,'hasMore: pageEnd !== undefined','hasMore: false'),
('정리 번호 무시한 시작',F,'Math.max(cursor, prunedSeq)','cursor'),
('정리 번호를 0으로 읽음',S,'row?.prunedSeq ?? 0','0'),
('지금 번호가 정리 번호',S,'row?.currentSeq ?? 0','row?.prunedSeq ?? 0'),
('번호를 하나 덜 물음',F,'count: limit + 1','count: limit'),
('끊긴 때도 지금 번호를 커서로',F,'cursor: window.upTo','cursor: currentSeq'),
('다 들 때만 지금 번호, 아니면 셈으로',F,'pageEnd ?? currentSeq','pageEnd ?? pageStart + (limit ?? currentSeq - pageStart)'),
('빈 답을 먼저, 만료를 나중에',F,X+E,E+X),
('빈 답에서 정리 번호를 줌',F,'cursor: currentSeq, hasMore: false','cursor: Math.max(currentSeq, prunedSeq), hasMore: false'),
('번호는 트랜잭션 밖, 행은 안(먼저 여는 문장 없음)',F,'await syncSeqs(trx, userId)','await syncSeqs(this.db, userId)'),
('snapshot만 격리를 낮춤',F,"return this.db.transaction().setIsolationLevel('repeatable read').execute(read);","return this.db.transaction().execute(read);"),
]
k,n=map(int,sys.argv[1].split('/'))
for i,(name,file,old,new) in enumerate(M):
    if i and i%n!=k: continue
    src=open(file).read()
    if src.count(old)!=1: print(f'## [mut] {src.count(old)}번 나옴: {name}',flush=True); continue
    open(file,'w').write(src.replace(old,new))
    r=subprocess.run('timeout -k 5 300 bash -c '+shlex.quote(TEST),shell=True,capture_output=True,text=True,errors='replace')
    open(file,'w').write(src)
    bad=sorted({l.strip()[:120] for l in (r.stdout+r.stderr).splitlines() if '(fail)' in l})
    print(f"## [mut] {'잡음' if r.returncode else '통과'} rc={r.returncode}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
