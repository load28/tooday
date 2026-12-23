from harness import *
S=B+'modules/task/adapters/sql.ts'; T=bff(['src/modules/task'])
OC="        .onConflict((conflict) => conflict.column('id').doNothing())\n"
P=OC+"        .returning('id')\n        .executeTakeFirst();\n      if (!inserted) throw new DomainError(DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND);\n"
K=OC+"        .returning(TASK_COLUMNS)\n        .executeTakeFirst();\n      if (!row) throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);\n"
run([
 ('둘 다 옛 코드',[(S,P,P.replace(OC,'')),(S,K,K.replace(OC,''))],T),
 ('프로젝트만 고침',[(S,K,K.replace(OC,''))],T),
 ('태스크만 고침',[(S,P,P.replace(OC,''))],T),
 ('태스크: 겹치면 남의 행을 돌려줌',[(S,"      if (!row) throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);\n      return toTask(row);","      return toTask(row ?? (await trx.selectFrom('tasks').select(TASK_COLUMNS).where('id', '=', id ?? '').executeTakeFirstOrThrow()));")],T),
 ('프로젝트: 겹쳐도 만든 것처럼 답함',[(S,"      if (!inserted) throw new DomainError(DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND);\n","")],T),
 ('태스크: 겹치면 남의 행을 덮어씀',[(S,K,K.replace('doNothing()','doUpdateSet({ user_id: userId })'))],T),
 ('프로젝트: 겹치면 남의 행을 덮어씀',[(S,P,P.replace('doNothing()','doUpdateSet({ user_id: userId })'))],T),
 ('태스크: 다른 코드',[(S,K,K.replace('TASK_NOT_FOUND','PROJECT_NOT_FOUND'))],T),
 ('프로젝트: 다른 코드',[(S,P,P.replace('PROJECT_NOT_FOUND','TASK_NOT_FOUND'))],T),
 ('태스크: 먼저 보는 조회를 지움',[(S,"          return toTask(existing);\n","          existing;\n")],T),
])
