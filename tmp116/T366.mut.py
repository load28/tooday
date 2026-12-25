A='apps/bff/src/modules/task/adapters/'
import os
TEST=os.environ.get('MT','cd apps/bff; bun test ./src/modules/task ./src/account-deletion-order.test.ts ./src/task-sync.test.ts')
S,M=A+'sql/',A+'memory/'
REP="assertReplayable({ userId: existing.user_id, deleted: existing.deleted_at !== null }, { userId, notFound });\n      return existing;"
REPM="assertReplayable({ userId: existing.userId, deleted: existing.deletedAt !== null }, { userId, notFound: NOT_FOUND[table] });\n    return existing;"
MUTANTS=[
('바꾸지 않음',S+'tombstones.ts','return { tasks, projects };','return { tasks, projects };'),
('sql 정리: 끝낸 업무만 가리키면 지움',S+'tombstones.ts','and x.deleted_at is null',"and x.deleted_at is null and x.status <> 'done'"),
('mem 정리: 끝낸 업무만 가리키면 지움',M+'tombstones.ts','task.deletedAt === null)',"task.deletedAt === null && task.status !== 'done')"),
('sql 만들기: 쿼터를 지워진 ID보다 먼저',S+'create-row.ts','if (existing) {','if (existing?.deleted_at) await assertBelowQuota(trx, table, userId, quota);\n    if (existing) {'),
('mem 만들기: 쿼터를 지워진 ID보다 먼저',M+'create-row.ts','if (existing) {','if (existing?.deletedAt && liveRowsOf(rows, userId).length >= quota) throw new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED);\n  if (existing) {'),
('mem seq: 남의 seq도 덮음',M+'database.ts','this.syncSeqs.set(userId, seq);','for (const id of [...this.syncSeqs.keys(), userId]) this.syncSeqs.set(id, seq);'),
('mem 정리 seq: 남의 것도 덮음',M+'database.ts','this.prunedSeqs.set(userId, Math.max(this.prunedSyncSeq(userId), seq));','for (const id of [...this.syncSeqs.keys()]) this.prunedSeqs.set(id, Math.max(this.prunedSyncSeq(id), seq));'),
('mem 정리 seq: 뒤로 감',M+'database.ts','Math.max(this.prunedSyncSeq(userId), seq)','seq'),
('sql 정리 seq: 뒤로 감',S+'tombstones.ts','greatest(u.sync_pruned_seq, m.max_seq)','m.max_seq'),
('sql 쿼터: 지운 것도 셈',S+'create-row.ts',"    .where('deleted_at', 'is', null)\n    .executeTakeFirstOrThrow",'    .executeTakeFirstOrThrow'),
('mem 쿼터: 지운 것도 셈',M+'create-row.ts','liveRowsOf(rows, userId).length','[...rows.values()].filter((row) => row.userId === userId).length'),
('sql 쿼터: 끝낸 업무는 안 셈',S+'create-row.ts',"    .where('deleted_at', 'is', null)\n    .executeTakeFirstOrThrow","    .where('deleted_at', 'is', null)\n    .$if(table === 'tasks', (qb) => (qb as any).where('status', '!=', 'done'))\n    .executeTakeFirstOrThrow"),
('sql 밀린 일: id 순서 뺌',S+'tasks.ts',"      .orderBy('id')\n",''),
('mem 밀린 일: id 순서 뺌',M+'tasks.ts',' || a.id.localeCompare(b.id)',''),
('sql 범위: 시작 시각 순서 뺌',S+'tasks.ts',".where('date', '<=', to)\n      .orderBy('date')\n      .orderBy('start_at')",".where('date', '<=', to)\n      .orderBy('date')"),
('sql 프로젝트별: 순서 뺌',S+'tasks.ts',".where('project_id', '=', projectId)\n      .where('deleted_at', 'is', null)\n      .orderBy('date')\n      .orderBy('start_at')",".where('project_id', '=', projectId)\n      .where('deleted_at', 'is', null)"),
('mem 프로젝트별: 순서 뺌',M+'tasks.ts',".filter((row) => row.projectId === projectId)\n      .sort(byDateAndStartAt)",".filter((row) => row.projectId === projectId)"),
('sql 프로젝트별: 지운 업무도 줌',S+'tasks.ts',".where('project_id', '=', projectId)\n      .where('deleted_at', 'is', null)",".where('project_id', '=', projectId)"),
('sql 델타: 페이지를 정리 seq부터 세지 않음',S+'sync-reader.ts','Math.max(cursor, prunedSeq)','cursor'),
('mem 델타: 페이지를 정리 seq부터 세지 않음',M+'sync-reader.ts','Math.max(cursor, prunedSeq)','cursor'),
('sql 고치기: 버전을 안 올림',S+'tasks.ts',"          version: eb('version', '+', 1),\n",''),
('sql 지우기: 버전을 안 올림',S+'tasks.ts',", version: eb('version', '+', 1) }))",' }))'),
('sql 정리: 업무를 오래된 것부터 고르지 않음',S+'tombstones.ts','order by t.deleted_at\n','order by t.deleted_at desc\n'),
('sql 정리: 프로젝트를 오래된 것부터 고르지 않음',S+'tombstones.ts','order by p.deleted_at\n','order by p.deleted_at desc\n'),
('sql 정리: 프로젝트의 기준 시각을 안 봄',S+'tombstones.ts','and p.deleted_at < ${deletedBefore}',''),
('mem 정리: 프로젝트의 기준 시각을 안 봄',M+'tombstones.ts','pickTombstones(projects, input)','pickTombstones(projects, { ...input, deletedBefore: new Date(8.64e15) })'),
('sql 정리: 상한을 프로젝트에 안 걺',S+'tombstones.ts','order by p.deleted_at\n        limit ${limit}','order by p.deleted_at'),
('mem 정리 seq: 가장 작은 값',M+'tombstones.ts','this.db.raisePrunedSyncSeq(userId, syncSeq);','if (this.db.prunedSyncSeq(userId) === 0) this.db.raisePrunedSyncSeq(userId, syncSeq);'),
('mem 쿼터: 끝낸 업무는 안 셈',M+'create-row.ts','liveRowsOf(rows, userId).length >=','liveRowsOf(rows, userId).filter((row) => (row as any).status !== "done").length >='),
('mem 정리: 상한을 프로젝트에 안 걺',M+'tombstones.ts','pickTombstones(projects, input)','pickTombstones(projects, { ...input, limit: Infinity })'),
('sql 정리: 업무의 상한을 안 걺',S+'tombstones.ts','order by t.deleted_at\n        limit ${limit}','order by t.deleted_at'),
('sql 정리: 기준 시각에 지운 업무도 지움',S+'tombstones.ts','t.deleted_at < ${','t.deleted_at <= ${'),
('sql 정리: 기준 시각에 지운 프로젝트도 지움',S+'tombstones.ts','p.deleted_at < ${','p.deleted_at <= ${'),
('mem 정리: 기준 시각에 지운 것도 지움',M+'tombstones.ts','row.deletedAt < cutoff','row.deletedAt <= cutoff'),
]
