M='apps/bff/src/modules/task/adapters/sql/tombstones.ts'
TEST='cd apps/bff; tsc --noEmit && bun test ./src/modules/task ./src/account-deletion-order.test.ts'
MUTANTS=[
('바꾸지 않음(통과해야 함)',M,'greatest','greatest'),
('user_id를 뺌',M,'x.user_id = p.user_id and x.project_id','x.project_id'),
('project_id를 뺌',M,'x.user_id = p.user_id and x.project_id = p.id','x.user_id = p.user_id'),
('인덱스를 못 쓰게 비교',M,'x.user_id = p.user_id and',"x.user_id::text = p.user_id::text and"),
('지운 업무도 셈',M,'x.project_id = p.id and x.deleted_at is null','x.project_id = p.id'),
('남의 업무를 찾음',M,'x.user_id = p.user_id','x.user_id <> p.user_id'),
]
