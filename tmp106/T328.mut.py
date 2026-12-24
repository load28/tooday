R='apps/bff/src/modules/task/adapters/memory/'
MUTANTS=[
('프로젝트를 한 턴 늦게 읽음',R+'sync-reader.ts',"    const [tasks, projects] = await Promise.all([taskRead, this.projects.listByUser(userId)]);","    const tasks = await taskRead;\n    const projects = await this.projects.listByUser(userId);"),
('커서를 뒤에 읽음',R+'sync-reader.ts',"    const cursor = this.db.currentSyncSeq(userId);\n    const [tasks, projects] = await Promise.all([taskRead, this.projects.listByUser(userId)]);\n","    const [tasks, projects] = await Promise.all([taskRead, this.projects.listByUser(userId)]);\n    const cursor = this.db.currentSyncSeq(userId);\n"),
('업무를 한 턴 늦게 읽음',R+'sync-reader.ts',"  private async tasksIn(userId: string, scope: TaskScope): Promise<Task[]> {\n","  private async tasksIn(userId: string, scope: TaskScope): Promise<Task[]> {\n    await null;\n"),
('델타의 업무를 한 턴 늦게',R+'sync-reader.ts',"    const [tasks, projects] = await Promise.all([this.tasks.changesSince(window), this.projects.changesSince(window)]);","    const projects = await this.projects.changesSince(window);\n    const tasks = await this.tasks.changesSince(window);"),
('위 끝을 안 봄',R+'database.ts'," && row.syncSeq <= upTo",""),
('커서를 포함',R+'database.ts',"row.syncSeq > cursor","row.syncSeq >= cursor"),
('남의 변경까지',R+'database.ts',"row.userId === userId && row.syncSeq","row.syncSeq"),
('지운 것도 살아 있음',R+'database.ts',".filter((row) => row.userId === userId && row.deletedAt === null)",".filter((row) => row.userId === userId)"),
('남의 것도 찾음',R+'database.ts',"row?.userId === userId && row.deletedAt === null","row?.deletedAt === null"),
('두 표가 다른 번호를 씀',R+'create-row.ts',"syncSeq: db.issueSyncSeq(userId)","syncSeq: rows.size + 1"),
('상한 하나 더',R+'create-row.ts',".length >= quota",".length > quota"),
('재시도가 상한 뒤',R+'create-row.ts',"  const existing =","  if (liveRowsOf(rows, userId).length >= quota) throw new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED);\n  const existing ="),
('맨 뒤가 아님',R+'create-row.ts',"position > last","position < last"),
('정리해도 정리 seq를 안 올림',R+'tombstones.ts',"      this.db.raisePrunedSyncSeq(userId, syncSeq);\n",""),
('정리 경계가 느슨함',R+'tombstones.ts',"row.deletedAt < cutoff","row.deletedAt < cutoff + 120_000"),
('다시 지우면 바뀜',R+'tasks.ts',"    if (row.deletedAt !== null) return;\n",""),
('지울 때 판 번호를 안 올림',R+'tasks.ts',"deletedAt: Date.now(), version: row.version + 1","deletedAt: Date.now()"),
('고칠 때 seq를 안 씀',R+'tasks.ts',"toTaskFields(patch), { version: row.version + 1, syncSeq: this.db.issueSyncSeq(userId) }","toTaskFields(patch), { version: row.version + 1 }"),
]
TEST='cd apps/bff && bun test src/modules/task src/app.test.ts src/resource-protection.test.ts 2>&1'
