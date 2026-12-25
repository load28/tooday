from mutants import S, M
P='apps/bff/src/platform/db/sync.ts'
EXTRA=[
('추가 sql 정리 seq: 지운 것 가운데 가장 작은 값',S+'tombstones.ts','max(sync_seq) as max_seq','min(sync_seq) as max_seq'),
('추가 sql 정리 seq: 모든 사용자의 것을 올림',S+'tombstones.ts','where u.id = m.user_id','where true'),
('추가 sql seq: 이미 쓰던 남의 seq도 덮음',P,'  const seq = rows[0]?.seq;\n',"  const seq = rows[0]?.seq;\n  await sql`update sync_counters set seq = ${seq}`.execute(trx);\n"),
('추가 mem 정리: 오래된 것부터 고르지 않음',M+'tombstones.ts','.sort((a, b) => (a.deletedAt ?? 0) - (b.deletedAt ?? 0))',''),
('추가 sql 정리: 업무의 기준 시각을 안 봄',S+'tombstones.ts','and t.deleted_at < ${deletedBefore}',''),
('추가 sql 정리: 업무만 순서를 뺌',S+'tombstones.ts','order by t.deleted_at\n','order by t.id\n'),
('추가 sql 정리: 프로젝트만 순서를 뺌',S+'tombstones.ts','order by p.deleted_at\n','order by p.id\n'),
]
for t in ('tasks','projects'):
    EXTRA+=[
    (f'추가 sql 만들기: {t}만 쿼터를 지워진 ID보다 먼저',S+'create-row.ts','if (existing) {',f"if (existing?.deleted_at && table === '{t}') await assertBelowQuota(trx, table, userId, quota);\n    if (existing) {{"),
    (f'추가 mem 만들기: {t}만 쿼터를 지워진 ID보다 먼저',M+'create-row.ts','if (existing) {',f"if (existing?.deletedAt && table === '{t}' && liveRowsOf(rows, userId).length >= quota) throw new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED);\n  if (existing) {{"),
    ]
