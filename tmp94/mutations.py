import os,sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); from mutlib import run
D='apps/bff/src/platform/delete-in-batches.ts'; R='apps/bff/src/modules/auth/refresh-token-sweeper.ts'; T='apps/bff/src/modules/task/tombstone-sweeper.ts'; A='apps/bff/src/platform/db/audit-retention.ts'; M='apps/bff/src/platform/db/migrations.ts'; S='apps/bff/src/modules/task/adapters/sql.ts'; U='apps/bff/src/modules/auth/adapters/sql.ts'
FIN="if (Object.values(deletedInBatch).every((count) => count < batchSize)) return { deleted, finished: true };"
ADD="deleted = addCounts(deleted, deletedInBatch);"
items=[
('D 마지막 덜 찬 배치를 합계에서 뺌',D,ADD+"\n    "+FIN,FIN+"\n    "+ADD),
('D 끝나면 마지막 배치 수만 돌려줌',D,"return { deleted, finished: true }","return { deleted: deletedInBatch, finished: true }"),
('D 못 끝나면 빈 합계',D,"return { deleted, finished: false }","return { deleted: {}, finished: false }"),
('D 0건 종류를 필드에서 뺌',D,"Object.entries(batch).map","Object.entries(batch).filter(([, n]) => n > 0).map"),
('D 최대 배치의 마지막은 덜 차도 못 끝남',D,"count < batchSize)) return","count < batchSize) && batch < maxBatches - 1) return"),
('D 남은 만큼 줄여 부름',D,"await deleteBatch(batchSize)","await deleteBatch(batchSize - batch)"),
('D 도중 실패를 못 끝남으로 돌려줌',D,"const deletedInBatch = await deleteBatch(batchSize);","let deletedInBatch: DeletedCounts;\n    try { deletedInBatch = await deleteBatch(batchSize); } catch { return { deleted, finished: false }; }"),
('D 동시에 부름',D,"let deleted: DeletedCounts = {};","let deleted: DeletedCounts = {};\n  if (maxBatches > 1) void deleteBatch(batchSize).catch(() => {});"),
('D hasDeleted 앞 종류만',D,"Object.values(deleted).some","Object.values(deleted).slice(0, 1).some"),
('D hasDeleted 1건은 무시',D,"count > 0","count > 1"),
('R 못 끝남을 warn으로',R,"logger.info('refresh_token_sweep_unfinished'","logger.warn('refresh_token_sweep_unfinished'"),
('R 못 끝남에 필드 없음',R,"'refresh_token_sweep_unfinished', deleted","'refresh_token_sweep_unfinished'"),
('R 못 끝남 옛 이름',R,"'refresh_token_sweep_unfinished'","'refresh_tokens_swept'"),
('R 필드 이름',R,"({ deleted: await store","({ tokens: await store"),
('R runJob 안 넘김',R,"    runJob,\n    work","    work"),
('T 못 끝남을 warn으로',T,"logger.info('tombstone_prune_unfinished'","logger.warn('tombstone_prune_unfinished'"),
('T 못 끝남 옛 이름',T,"'tombstone_prune_unfinished'","'tombstones_pruned'"),
('T 프로젝트를 0으로',T,"({ ...(await pruner.pruneTombstones({ deletedBefore, limit })) })","({ ...(await pruner.pruneTombstones({ deletedBefore, limit })), projects: 0 })"),
('T 두 종류를 합쳐 셈',T,"({ ...(await pruner.pruneTombstones({ deletedBefore, limit })) })","{ const r = await pruner.pruneTombstones({ deletedBefore, limit }); return { tasks: r.tasks + r.projects, projects: 0 }; }"),
('T runJob 안 넘김',T,"    runJob,\n    work","    work"),
('A 못 끝남을 warn으로',A,"logger.info(finished ? 'audit_events_pruned' : 'audit_events_prune_unfinished', deleted)","(finished ? logger.info : logger.warn)(finished ? 'audit_events_pruned' : 'audit_events_prune_unfinished', deleted)"),
('A 못 끝나도 pruned도 남김',A,"      logger.info(finished ?","      if (!finished) logger.info('audit_events_pruned', deleted);\n      logger.info(finished ?"),
('A 토큰처럼 0행이면 없음',A,"      logger.info(finished ?","      if (finished && Object.values(deleted).every((n) => n === 0)) return;\n      logger.info(finished ?"),
('A runJob 안 넘김',A,"    runJob,\n    work","    work"),
('DB 감사 함수가 1,000행까지만',M,"            limit batch_size\n","            limit least(batch_size, 1000)\n"),
('DB 감사 함수가 순서 없이',M,"            order by occurred_at\n",""),
('DB 삭제 표식 업무가 1,000행까지만',S,"        order by deleted_at\n        limit ${limit}","        order by deleted_at\n        limit ${Math.min(limit, 1000)}"),
('DB 토큰이 1,000행까지만',U,"        limit ${limit}\n        for update skip locked","        limit ${Math.min(limit, 1000)}\n        for update skip locked"),
]
run(os.getcwd(),items[int(os.environ['PART'])::6],'cd apps/bff && NO_COLOR=1 bun test src/platform/delete-in-batches.test.ts src/modules/auth/refresh-token-sweeper.test.ts src/modules/task/tombstone-sweeper.test.ts src/platform/db/audit-retention.test.ts src/modules/task/adapters/tombstone.test.ts src/platform/db/migrations.test.ts src/resource-protection.test.ts src/modules/auth/adapters',workers=1)
