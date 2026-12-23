import subprocess
R='apps/bff/src/'; S=R+'modules/task/adapters/sql.ts'; Y=R+'platform/db/sync.ts'; H=R+'platform/db/testing.ts'
OC="        .onConflict((conflict) => conflict.column('id').doNothing())\n"
P=OC+"        .returning('id')\n"; K=OC+"        .returning(TASK_COLUMNS)\n"
PT="      if (!inserted) throw new DomainError(DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND);\n"
KT="      if (!row) throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);\n"
KF=K+"        .executeTakeFirst();\n"+KT
KB=K+"        .executeTakeFirst();\n"
LOCK="    await sql`select pg_advisory_xact_lock(hashtext(${userId}))`.execute(trx);\n"
KEEP=("  return db.transaction().execute(async (trx) => {\n","  const out = await db.transaction().execute(async (trx) => {\n")
FN="    return fn(trx, () => nextSyncSeq(trx, userId));\n  });\n"
FNK="    try {\n      return { ok: await fn(trx, () => nextSyncSeq(trx, userId)) };\n    } catch (error) {\n      if ((error as Error).constructor.name === 'DomainError') return { error };\n      throw error;\n    }\n  });\n  if ('error' in out) throw out.error;\n  return out.ok as T;\n"
WAIT="    if ((rows[0]?.waiting ?? 0) >= count) return;\n"
M=[
 ('half: only project fixed',[(S,K,K.replace(OC,''))]),
 ('half: only task fixed',[(S,P,P.replace(OC,''))]),
 ('project: throw removed',[(S,PT,'')]),
 ('task: answers with sent values when it lost',[(S,KF+"      return toTask(row);",KB+"      return row ? toTask(row) : { id: id ?? '', projectId, title, date, startAt, durationMin, status: 'todo' as const, version: 1 };")]),
 ('project: raw Error instead of DomainError',[(S,PT,"      if (!inserted) throw new Error('lost');\n")]),
 ('task: raw Error instead of DomainError',[(S,KF,KB+"      if (!row) throw new Error('lost');\n")]),
 ('project: throws even when inserted',[(S,PT,PT.replace('!inserted','inserted'))]),
 ('rejected writes commit their seq',[(Y,*KEEP),(Y,FN,FNK)]),
 ('per-user lock removed',[(Y,LOCK,'')]),
 ('task: loser overwrites title, still 404 (where never true on insert)',[(S,K,K.replace('doNothing()','doUpdateSet({ title: userId }).where("tasks.user_id", "=", userId)'))]),
 ('project: skips insert on conflict via where not exists only (target dropped)',[(S,P,P.replace("conflict.column('id').doNothing()","conflict.doNothing()"))]),
 ('helper returns at once (EXPECT survive: pass must not depend on timing)',[(H,WAIT,"    if (rows.length >= 0 || count) return;\n")]),
]
for name,edits in M:
    old={}
    for p,a,b in edits:
        s=open(p).read(); old.setdefault(p,s); assert s.count(a)==1,(name,p,s.count(a)); open(p,'w').write(s.replace(a,b))
    r=subprocess.run(['bun','test','src/modules/task','src/modules/auth/adapters'],cwd='apps/bff',capture_output=True,text=True)
    for p,s in old.items(): open(p,'w').write(s)
    f=sorted({l.split(' [')[0] for l in (r.stdout+r.stderr).splitlines() if l.startswith('(fail)')})
    print('RESULT','CAUGHT' if r.returncode else 'SURVIVED',name,len(f),flush=True)
    for l in f[:9]: print('RESULT    ',l[:170],flush=True)
