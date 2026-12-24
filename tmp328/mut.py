import subprocess,sys
side,part=sys.argv[1],sys.argv[2]; k,n=map(int,part.split('/'))
M='apps/bff/src/modules/task/adapters/memory'
O=M+'.ts'; D,C,P,T,S,B=[f'{M}/{x}.ts' for x in('database','create-row','projects','tasks','sync-reader','tombstones')]
OW="record.userId === userId && record.syncSeq > cursor"
MUT=[
('목록이 남의 것도',[(O,".filter((record) => record.userId === userId && !record.deleted",".filter((record) => !record.deleted")],[(D,"row.userId === userId && row.deletedAt === null);","row.deletedAt === null);")]),
('목록이 지운 것도',[(O,".filter((record) => record.userId === userId && !record.deleted",".filter((record) => record.userId === userId")],[(D,"row.userId === userId && row.deletedAt === null);","row.userId === userId);")]),
('하나 찾기가 남의 것도',[(O,"record && record.userId === userId && !record.deleted","record && !record.deleted")],[(D,"row?.userId === userId && row.deletedAt === null","row?.deletedAt === null")]),
('하나 찾기가 지운 것도',[(O,"record && record.userId === userId && !record.deleted","record && record.userId === userId")],[(D,"row?.userId === userId && row.deletedAt === null","row?.userId === userId")]),
('델타가 남의 것도',[(O,OW,"record.syncSeq > cursor")],[(D,"row.userId === userId && row.syncSeq > cursor","row.syncSeq > cursor")]),
('델타가 커서를 포함',[(O,"record.syncSeq > cursor","record.syncSeq >= cursor")],[(D,"row.syncSeq > cursor","row.syncSeq >= cursor")]),
('델타 순서 거꾸로',[(O,"a.syncSeq - b.syncSeq","b.syncSeq - a.syncSeq")],[(D,"a.syncSeq - b.syncSeq","b.syncSeq - a.syncSeq")]),
('페이지의 위 끝을 안 봄',[(O,"change.syncSeq <= upTo","change.syncSeq <= Infinity")],[(D," && row.syncSeq <= upTo","")]),
('페이지 시작이 정리 seq를 안 봄',[(O,"Math.max(cursor, prunedSeq)","cursor")],[(S,"Math.max(cursor, prunedSeq)","cursor")]),
('끝 페이지 커서가 0',[(O,"pageEnd ?? current","pageEnd ?? 0")],[(S,"upTo: pageEnd ?? current","upTo: pageEnd ?? 0")]),
('만료를 안 봄',[(O,"if (isSyncCursorExpired(cursor, prunedSeq))","if (false)")],[(S,"if (isSyncCursorExpired(cursor, prunedSeq))","if (false)")]),
('hasMore 늘 거짓',[(O,"hasMore: pageEnd !== undefined","hasMore: false")],[(S,"hasMore: pageEnd !== undefined","hasMore: false")]),
('seq가 사용자를 섞음',[(O,"const next = (this.seqs.get(userId) ?? 0) + 1;","const next = Math.max(0, ...this.seqs.values()) + 1;")],[(D,"const seq = this.currentSyncSeq(userId) + 1;","const seq = Math.max(0, ...this.syncSeqs.values()) + 1;")]),
('정리 seq가 뒤로 감',[(O,"Math.max(this.pruned.get(userId) ?? 0, seq)","seq")],[(D,"Math.max(this.prunedSyncSeq(userId), seq)","seq")]),
('정리 seq가 사용자를 안 가림',[(O,"return this.pruned.get(userId) ?? 0;","return Math.max(0, ...this.pruned.values());")],[(D,"return this.prunedSeqs.get(userId) ?? 0;","return Math.max(0, ...this.prunedSeqs.values());")]),
('상한 하나 더',[(O,"active >= quota","active > quota")],[(C,".length >= quota",".length > quota")]),
('상한이 지운 것도 셈',[(O,"if (record.userId === userId && !record.deleted) active += 1;","if (record.userId === userId) active += 1;")],[(C,"liveRowsOf(rows, userId).length","[...rows.values()].filter((row) => row.userId === userId).length")]),
('상한이 남의 것도 셈',[(O,"if (record.userId === userId && !record.deleted) active += 1;","if (!record.deleted) active += 1;")],[(C,"liveRowsOf(rows, userId).length","[...rows.values()].filter((row) => row.deletedAt === null).length")]),
('재시도를 상한 뒤에 봄',[(O,"    const existing = id === undefined ? undefined : this.byId.get(id);","    assertBelowQuota(this.byId.values(), userId, this.quota);\n    const existing = id === undefined ? undefined : this.byId.get(id);")],[(C,"  const existing =","  if (liveRowsOf(rows, userId).length >= quota) throw new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED);\n  const existing =")]),
('재시도가 seq를 씀',[(O,"      assertReplayable(existing,","      existing.syncSeq = this.counter.next(userId);\n      assertReplayable(existing,")],[(C,"    return existing;","    existing.syncSeq = db.issueSyncSeq(userId);\n    return existing;")]),
('남의 id를 그대로 돌려줌',[(O,"assertReplayable(existing, { userId,","assertReplayable(existing, { userId: existing.userId,")],[(C,"{ userId, notFound: NOT_FOUND[table] }","{ userId: existing.userId, notFound: NOT_FOUND[table] }")]),
('없음 코드가 서로 바뀜',[(O,"notFound: DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND","notFound: DOMAIN_ERROR_CODES.TASK_NOT_FOUND")],[(C,"projects: DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND","projects: DOMAIN_ERROR_CODES.TASK_NOT_FOUND")]),
('맨 뒤가 아님',[(O,"record.position > last","record.position < last")],[(C,"position > last","position < last")]),
('자리를 남의 것에서 이음',[(O,"if (record.userId === userId && (last === null","if ((last === null")],[(C,"if (owner === userId && (last === null","if ((last === null")]),
('고칠 때 판 번호 그대로',[(O,"    Object.assign(record, toTaskFields(patch));\n    record.version += 1;","    Object.assign(record, toTaskFields(patch));")],[(T,"toTaskFields(patch), { version: row.version + 1, ","toTaskFields(patch), { ")]),
('고칠 때 seq 안 씀',[(O,"    record.syncSeq = this.counter.next(userId);\n    return toTask(record);","    return toTask(record);")],[(T,"{ version: row.version + 1, syncSeq: this.db.issueSyncSeq(userId) });\n    return","{ version: row.version + 1 });\n    return")]),
('지울 때 판 번호 그대로',[(O,"    record.deletedAt = Date.now();\n    record.version += 1;","    record.deletedAt = Date.now();")],[(T,"deletedAt: Date.now(), version: row.version + 1","deletedAt: Date.now()")]),
('지울 때 seq 안 씀',[(O,"    record.version += 1;\n    record.syncSeq = this.counter.next(userId);\n  }","    record.version += 1;\n  }")],[(T,"{ deletedAt: Date.now(), version: row.version + 1, syncSeq: this.db.issueSyncSeq(userId) }","{ deletedAt: Date.now(), version: row.version + 1 }")]),
('다시 지우면 또 바뀜',[(O,"    if (record.deleted) return;\n","")],[(T,"    if (row.deletedAt !== null) return;\n","")]),
('남의 업무를 지움',[(O,"if (record?.userId !== userId) throw","if (!record) throw")],[(T,"if (row?.userId !== userId) throw","if (!row) throw")]),
('밀린 일의 수가 limit까지',[(O,"count: overdue.length","count: overdue.slice(0, limit).length")],[(T,"count: overdue.length","count: overdue.slice(0, limit).length")]),
('정리 경계가 2분 느슨함',[(O,"record.deletedAt < cutoff","record.deletedAt < cutoff + 120_000")],[(B,"row.deletedAt < cutoff","row.deletedAt < cutoff + 120_000")]),
('정리가 살아 있는 것도',[(O,"record.deleted && record.deletedAt !== undefined && record.deletedAt < cutoff","(record.deletedAt ?? 0) < cutoff")],[(B,"row.deletedAt !== null && row.deletedAt < cutoff","(row.deletedAt ?? 0) < cutoff")]),
('정리가 seq를 안 올림',[(O,"      this.counter.markPruned(record.userId, record.syncSeq);\n","")],[(B,"      this.db.raisePrunedSyncSeq(userId, syncSeq);\n","")]),
('정리가 limit을 안 봄',[(O,"    .slice(0, limit);\n}","    .slice(0);\n}")],[(B,"    .slice(0, limit);\n}","    .slice(0);\n}")]),
('늦게 지운 것부터 정리',[(O,"(a.deletedAt ?? 0) - (b.deletedAt ?? 0)","(b.deletedAt ?? 0) - (a.deletedAt ?? 0)")],[(B,"(a.deletedAt ?? 0) - (b.deletedAt ?? 0)","(b.deletedAt ?? 0) - (a.deletedAt ?? 0)")]),
('참조된 프로젝트도 정리',[(O,".filter((record) => !referenced(record.id))","")],[(B,".filter((project) => !referenced.has(project.id))","")]),
('지운 업무의 참조도 침',[(O,"if (!record.deleted && record.projectId === projectId) return true;","if (record.projectId === projectId) return true;")],[(B,".filter((task) => task.deletedAt === null)","")]),
('프로젝트를 한 턴 늦게 읽음',[(O,"    const [tasks, projects, cursor] = await Promise.all([\n      taskRead,\n      this.projects.listByUser(userId),","    const [tasks, projects, cursor] = await Promise.all([\n      taskRead,\n      Promise.resolve().then(() => this.projects.listByUser(userId)),")],[(S,"[taskRead, this.projects.listByUser(userId)]","[taskRead, Promise.resolve().then(() => this.projects.listByUser(userId))]")]),
('업무를 한 턴 늦게 읽음',[(O,"        ? this.tasks.listRange({ userId, ...scope })","        ? Promise.resolve().then(() => this.tasks.listRange({ userId, ...scope }))")],[(S,"TaskScope): Promise<Task[]> {\n","TaskScope): Promise<Task[]> {\n    await null;\n")]),
('커서를 한 턴 늦게 읽음',[(O,"      this.projects.listByUser(userId),\n      this.tasks.syncCursor(userId),","      this.projects.listByUser(userId),\n      Promise.resolve().then(() => this.tasks.syncCursor(userId)),")],[(S,"    const cursor = this.db.currentSyncSeq(userId);\n    const [tasks, projects] = await Promise.all([taskRead, this.projects.listByUser(userId)]);\n","    const [tasks, projects] = await Promise.all([taskRead, this.projects.listByUser(userId)]);\n    const cursor = this.db.currentSyncSeq(userId);\n")]),
('델타의 업무를 한 턴 늦게',[(O,"      this.tasks.changesSince({ userId, cursor }),","      Promise.resolve().then(() => this.tasks.changesSince({ userId, cursor })),")],[(S,"[this.tasks.changesSince(window),","[Promise.resolve().then(() => this.tasks.changesSince(window)),")]),
('델타의 커서를 한 턴 늦게',[(O,"      this.projects.changesSince({ userId, cursor }),\n      this.tasks.syncCursor(userId),","      this.projects.changesSince({ userId, cursor }),\n      Promise.resolve().then(() => this.tasks.syncCursor(userId)),")],[(S,"    const current = this.db.currentSyncSeq(userId);","    await null;\n    const current = this.db.currentSyncSeq(userId);")]),
]
TESTS='src/modules/task src/app.test.ts src/resource-protection.test.ts'
def run(cmd):
    try: r=subprocess.run(cmd,shell=True,capture_output=True,text=True,cwd='apps/bff',timeout=170)
    except subprocess.TimeoutExpired: return 1,'(시간 초과)'
    return r.returncode,r.stdout+r.stderr
if __name__=='__main__':
    code,out=run(f'bun test {TESTS}'); print(f'## 바꾸지 않은 코드 {"통과" if code==0 else "실패"}',flush=True)
    for i,(name,old,new) in enumerate(MUT):
        if not any(w in name for w in ('정리','참조')): continue
        if i%n!=k: continue
        edits=old if side=='main' else new
        saved={f:open(f).read() for f,_,_ in edits}; missing=False
        for f,a,b in edits:
            s=open(f).read(); missing|=a not in s; open(f,'w').write(s.replace(a,b))
        try:
            if missing: print(f'## {side} 못 찾음 | {name}',flush=True); continue
            code,out=run(f'bun test {TESTS}')
            fails=sorted({l.strip()[7:120] for l in out.splitlines() if '(fail)' in l})
            line=f"## {side} {'잡음' if code else '살아남음'} | {name} | {len(fails)}"
            if side=='new':
                c2,o2=run('QUICK=1 LONG_MS=6000 bun test src/tmp328-fuzz.test.ts')
                line+=f" | 비교 {'다름' if c2 else '같음'}"
            print(line+f" | {fails[:1]}",flush=True)
        finally:
            for f,s in saved.items(): open(f,'w').write(s)
