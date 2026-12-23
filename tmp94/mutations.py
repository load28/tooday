import os,sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); from mutlib import run
D='apps/bff/src/platform/delete-in-batches.ts'; R='apps/bff/src/modules/auth/refresh-token-sweeper.ts'; T='apps/bff/src/modules/task/tombstone-sweeper.ts'; A='apps/bff/src/platform/db/audit-retention.ts'
RU="if (!finished) logger.info('refresh_token_sweep_unfinished', deleted);\n      else "; TU="if (!finished) logger.info('tombstone_prune_unfinished', deleted);\n      else "
FIFTY='limits = { batchSize: 5_000, maxBatches: 50 },\n'; SMALL='limits = { batchSize: 500, maxBatches: 100 },\n'
def dflt(p, name): return [(f'{name}: 최대 배치 기본값만 따로 50',p,'  limits,\n  runJob' if p==R else '  limits,\n}',('  '+FIFTY+'  runJob') if p==R else ('  '+FIFTY+'}')),(f'{name}: 배치 크기 기본값만 따로 500',p,'  limits,\n  runJob' if p==R else '  limits,\n}',('  '+SMALL+'  runJob') if p==R else ('  '+SMALL+'}'))]
items=[('반복: every→some',D,'.every(','.some('),('반복: 앞 종류만 본다',D,'Object.values(deletedInBatch).every(','Object.values(deletedInBatch).slice(0, 1).every('),
('반복: 뒤 종류만 본다',D,'Object.values(deletedInBatch).every(','Object.values(deletedInBatch).slice(-1).every('),
('반복: 합계로 본다',D,'Object.values(deletedInBatch).every(','Object.values(deleted).every('),
('반복: <→<=',D,'count < batchSize','count <= batchSize'),('반복: 0이어야 끝',D,'count < batchSize','count === 0'),('반복: 한 번 더',D,'batch < maxBatches','batch <= maxBatches'),
('반복: 한 번 덜',D,'let batch = 0','let batch = 1'),('반복: 한 번만',D,"return { deleted, finished: true };\n  }","return { deleted, finished: true };\n    break;\n  }"),
('반복: 닿아도 끝남',D,'finished: false }','finished: true }'),('반복: 덜 차도 못 끝남',D,'finished: true }','finished: false }'),
('기본: 최대 배치 50',D,'maxBatches: 100','maxBatches: 50'),('기본: 최대 배치 101',D,'maxBatches: 100','maxBatches: 101'),('기본: 500행',D,'batchSize: 5_000','batchSize: 500'),
('합계: 마지막 것만',D,'(total[kind] ?? 0) + count','count'),('hasDeleted: every',D,'.some((count)','.every((count)'),
('반복: 실패를 삼킴',D,'await deleteBatch(batchSize);','await deleteBatch(batchSize).catch(() => ({}) as DeletedCounts);'),
('토큰: 못 끝남을 안 알림',R,RU,''),('토큰: 두 줄을 남김',R,'deleted);\n      else if','deleted);\n      if'),('토큰: 0행도 남김',R,'else if (hasDeleted(deleted))','else'),
('토큰: 한도를 안 넘김',R,"async (limit) => ({ deleted: await store.deleteExpired(limit) }),\n        limits,","async (limit) => ({ deleted: await store.deleteExpired(limit) }),"),
('표식: 못 끝남을 안 알림',T,TU,''),('표식: 두 줄을 남김',T,'deleted);\n      else if','deleted);\n      if'),('표식: 0행도 남김',T,'else if (hasDeleted(deleted))','else'),
('표식: 기준 시각이 움직임',T,'{ deletedBefore, limit }','{ deletedBefore: new Date(now() - retentionMs), limit }'),('표식: 한도를 안 넘김',T,'limit })) }), limits)','limit })) }))'),
('표식: 업무만 센다',T,'({ ...(await pruner.pruneTombstones({ deletedBefore, limit })) })','({ tasks: (await pruner.pruneTombstones({ deletedBefore, limit })).tasks })'),
('감사: 0행이면 안 남김',A,"      logger.info(finished ?","      if (deleted.deleted) logger.info(finished ?"),('감사: 늘 끝남',A,"finished ? 'audit_events_pruned' : 'audit_events_prune_unfinished'","'audit_events_pruned'"),
('감사: 한도를 안 넘김',A,'pruneBatch(db, limit), limits)','pruneBatch(db, limit))'),('감사: 함수에 늘 5,000',A,'prune_audit_events(${limit})','prune_audit_events(${5_000})'),
('감사: 함수에 늘 2',A,'prune_audit_events(${limit})','prune_audit_events(${2})'),
*dflt(R,'토큰'),*dflt(T,'표식')[:0],*dflt(A,'감사'),
('표식: 최대 배치 기본값만 따로 50',T,'  limits,\n}: PruneOnceOptions','  '+FIFTY+'}: PruneOnceOptions'),('표식: 배치 크기 기본값만 따로 500',T,'  limits,\n}: PruneOnceOptions','  '+SMALL+'}: PruneOnceOptions'),
('토큰: 주기 1분',R,'60 * 60 * 1000','60 * 1000'),('토큰: 주기 2시간',R,'60 * 60 * 1000','2 * 60 * 60 * 1000'),('표식: 주기 1시간',T,'6 * 60 * 60 * 1000','60 * 60 * 1000'),('감사: 주기 12시간',A,'24 * 60 * 60 * 1000','12 * 60 * 60 * 1000'),
('토큰: 실패 이름',R,'refresh_token_sweep_failed','refresh_token_failed'),('표식: 실패 이름',T,'tombstone_prune_failed','tombstone_failed'),('감사: 실패 이름',A,'audit_events_prune_failed','audit_failed'),
]
run(os.getcwd(),items,'cd apps/bff && NO_COLOR=1 bun test src/platform/delete-in-batches.test.ts src/modules/auth/refresh-token-sweeper.test.ts src/modules/task/tombstone-sweeper.test.ts src/platform/db/audit-retention.test.ts src/modules/task/adapters/tombstone.test.ts',workers=1)
