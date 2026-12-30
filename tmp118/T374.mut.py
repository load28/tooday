F='apps/bff/src/modules/task/adapters/sql/sync-reader.ts';S='apps/bff/src/platform/db/sync.ts'
TEST='cd apps/bff; bun test src/modules/task/adapters src/task-sync.test.ts src/resource-protection.test.ts'
E='      if (cursor >= currentSeq) return { tasks: [], projects: [], cursor: currentSeq, hasMore: false };\n'
L='currentSeq - pageStart <= limit'
MUTANTS=[('바꾸지 않음',F,E,E),
('일찍 끝내지 않음',F,E,''),
('일찍 끝내며 온 커서를 줌',F,'cursor: currentSeq, hasMore: false','cursor, hasMore: false'),
('일찍 끝내며 더 있다고 함',F,'cursor: currentSeq, hasMore: false','cursor: currentSeq, hasMore: true'),
('하나 남아도 끝냄',F,'cursor >= currentSeq','cursor + 1 >= currentSeq'),
('늘 끊을 자리를 물음',F,'limit === undefined || '+L,'limit === undefined'),
('늘 넘지 않는다고 봄',F,'limit === undefined || '+L,'true'),
('경계를 넓힘',F,L,'currentSeq - pageStart <= limit + 1'),
('경계를 좁힘',F,L,'currentSeq - pageStart < limit'),
('정리 번호를 안 봄',F,'syncPageEnd(await nextChangeSeqs(trx, { userId, cursor: pageStart,','syncPageEnd(await nextChangeSeqs(trx, { userId, cursor,'),
('만료를 안 봄',F,'if (isSyncCursorExpired(cursor, prunedSeq)) {','if (false) {'),
('번호를 트랜잭션 밖에서',F,'await syncSeqs(trx, userId)','await syncSeqs(this.db, userId)'),
('행이 없으면 0이 아님',S,'row?.currentSeq ?? 0','row?.currentSeq ?? 1'),
('두 번호를 바꿈',S,"'sync_counters.seq as currentSeq', 'users.sync_pruned_seq as prunedSeq'","'sync_counters.seq as prunedSeq', 'users.sync_pruned_seq as currentSeq'"),
]
