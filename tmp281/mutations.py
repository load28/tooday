import sys
from harness import *
S=B+'modules/task/adapters/sql.ts'; T=bff(['src/modules/task'])
OC="        .onConflict((conflict) => conflict.column('id').doNothing())\n"
PT="      if (!inserted) throw new DomainError(DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND);\n"
KT="      if (!row) throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);\n"
P=OC+"        .returning('id')\n        .executeTakeFirst();\n"+PT
K=OC+"        .returning(TASK_COLUMNS)\n        .executeTakeFirst();\n"+KT
def catch(code): return "\n        .executeTakeFirst()\n        .catch(() => { throw new DomainError(DOMAIN_ERROR_CODES."+code+"); });\n"
def swallow(s,code): return s.replace("\n        .executeTakeFirst();\n",catch(code))
A=[
 ('둘 다 옛 코드',[(S,P,P.replace(OC,'')),(S,K,K.replace(OC,''))],T),
 ('프로젝트만 고침',[(S,K,K.replace(OC,''))],T),
 ('태스크만 고침',[(S,P,P.replace(OC,''))],T),
 ('태스크: 겹치면 남의 행을 돌려줌',[(S,K+"      return toTask(row);",K.replace(KT,'')+"      return toTask(row ?? (await trx.selectFrom('tasks').select(TASK_COLUMNS).where('id', '=', id ?? '').executeTakeFirstOrThrow()));")],T),
 ('프로젝트: 겹쳐도 만든 것처럼 답함',[(S,PT,"")],T),
 ('태스크: 겹치면 주인을 바꿈',[(S,K,K.replace('doNothing()','doUpdateSet({ user_id: userId })'))],T),
 ('프로젝트: 겹치면 주인을 바꿈',[(S,P,P.replace('doNothing()','doUpdateSet({ user_id: userId })'))],T),
 ('태스크: 겹치면 제목만 덮고 404',[(S,K,K.replace('doNothing()','doUpdateSet({ title })').replace('(!row)','(row)'))],T),
 ('프로젝트: 겹치면 이름만 덮음',[(S,P,P.replace('doNothing()','doUpdateSet({ name })'))],T),
]
C=[
 ('태스크: 다른 코드',[(S,K,K.replace('TASK_NOT_FOUND','PROJECT_NOT_FOUND'))],T),
 ('프로젝트: 다른 코드',[(S,P,P.replace('PROJECT_NOT_FOUND','TASK_NOT_FOUND'))],T),
 ('태스크: 먼저 보는 조회를 지움',[(S,"          return toTask(existing);\n","          existing;\n")],T),
 ('프로젝트: 먼저 보는 조회를 지움',[(S,"          return { project: { id: existing.id, name: existing.name, color: existing.color }, syncSeq: existing.sync_seq };\n","")],T),
 ('태스크: 모든 DB 오류를 404로',[(S,K,swallow(K,'TASK_NOT_FOUND'))],T),
 ('프로젝트: 모든 DB 오류를 404로',[(S,P,swallow(P,'PROJECT_NOT_FOUND'))],T),
 ('태스크: on conflict 없이 모든 오류를 404로',[(S,K,swallow(K.replace(OC,''),'TASK_NOT_FOUND'))],T),
 ('프로젝트: on conflict 없이 모든 오류를 404로',[(S,P,swallow(P.replace(OC,''),'PROJECT_NOT_FOUND'))],T),
 ('같은 뜻(살아남는 것이 맞음): 충돌 대상을 적지 않음',[(S,P,P.replace("conflict.column('id').doNothing()","conflict.doNothing()")),(S,K,K.replace("conflict.column('id').doNothing()","conflict.doNothing()"))],T),
]
run({'a':A,'c':C}[sys.argv[1]])
