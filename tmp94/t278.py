import os,sys; sys.path.insert(0,os.path.dirname(__file__)); from mutlib import run
D='apps/bff/src/platform/delete-in-batches.ts'; R='apps/bff/src/modules/auth/refresh-token-sweeper.ts'; T='apps/bff/src/modules/task/tombstone-sweeper.ts'; A='apps/bff/src/platform/db/audit-retention.ts'
items=[('every→some',D,'.every(','.some('),('<→<=',D,'count < batchSize','count <= batchSize'),('한 번 더',D,'run < maxBatches','run <= maxBatches'),
('닿아도 끝남',D,'finished: false','finished: true'),('기본 배치 50',D,'maxBatches: 100','maxBatches: 50'),('기본 행 수',D,'batchSize: 5_000','batchSize: 500'),
('합계가 마지막 것',D,'(total[kind] ?? 0) + count','count'),('some→every(hasDeleted)',D,'.some((count)','.every((count)'),
('토큰: 못 끝남을 안 알림',R,"if (!finished) logger.info('refresh_token_sweep_unfinished', deleted);\n      else ",""),
('토큰: 0행도 남김',R,'else if (hasDeleted(deleted))','else'),('토큰: 한도를 안 넘김',R,"async (limit) => ({ deleted: await store.deleteExpired(limit) }),\n        limits,","async (limit) => ({ deleted: await store.deleteExpired(limit) }),"),
('표식: 못 끝남을 안 알림',T,"if (!finished) logger.info('tombstone_prune_unfinished', deleted);\n      else ",""),('표식: 0행도 남김',T,'else if (hasDeleted(deleted))','else'),
('표식: 기준 시각이 움직임',T,'{ deletedBefore, limit }','{ deletedBefore: new Date(now() - retentionMs), limit }'),
('감사: 0행이면 안 남김',A,"      logger.info(finished ?","      if (deleted.deleted) logger.info(finished ?"),('감사: 늘 끝남',A,"finished ? 'audit_events_pruned' : 'audit_events_prune_unfinished'","'audit_events_pruned'"),
('토큰 주기',R,'60 * 60 * 1000','60 * 1000'),('표식 주기',T,'6 * 60 * 60 * 1000','6 * 60 * 1000'),('감사 주기',A,'24 * 60 * 60 * 1000','24 * 60 * 1000'),
]
run(os.getcwd(),items,'cd apps/bff && NO_COLOR=1 bun test src/platform/delete-in-batches.test.ts src/modules/auth/refresh-token-sweeper.test.ts src/modules/task/tombstone-sweeper.test.ts src/platform/db/audit-retention.test.ts src/modules/task/adapters/tombstone.test.ts',workers=1)
