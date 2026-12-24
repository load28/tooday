import subprocess, sys
Y = 'apps/bff/src/modules/task/adapters/sql/sync-reader.ts'
TESTS = sys.argv[1]
K, N = map(int, (sys.argv[2] if len(sys.argv) > 2 else '0/1').split('/'))
count = -1
SRC = open(Y).read()
LEVEL = "this.db.transaction().setIsolationLevel('repeatable read').execute(read)"
R_TASKS = "      const tasks = await new SqlTaskReader(trx).listRange(input);\n"
R_PROJECTS = "      const projects = await new SqlProjectReader(trx).listByUser(input.userId);\n"
R_CURSOR = "      const cursor = await currentSyncSeq(trx, input.userId);\n"
S_PROJECTS = "      const projects = await new SqlProjectReader(trx).listByUser(userId);\n"
S_CURSOR = "      const cursor = await currentSyncSeq(trx, userId);\n"
C_TASKS = "      const tasks = await new SqlTaskReader(trx).changesSince(window);\n"
C_PROJECTS = "      const projects = await new SqlProjectReader(trx).changesSince(window);\n"
SEQS = "[...(await seqsAfter('tasks')), ...(await seqsAfter('projects'))]"
db = lambda s: s.replace('trx', 'this.db')
again = lambda s: s.replace('(trx', '(await this.other(').replace('await (await', 'await (await')
def seqs_half(table):
    return [("  trx: Transaction<DatabaseSchema>,\n  { userId, cursor, count }", "  trx: any, other: any,\n  { userId, cursor, count }"),
            ("    trx\n      .selectFrom(table)", f"    (table === '{table}' ? other : trx)\n      .selectFrom(table)"),
            ("nextChangeSeqs(trx, {", "nextChangeSeqs(trx, this.db, {")]
def outside(sig):
    return [(sig + "    return this.inOneSnapshot(async (trx) => {", sig + "    return (async (read: any) => read(this.db))(async (trx: any) => {")]
SNAP = "  snapshot({ userId, scope }: { userId: string; scope: TaskScope }) {\n"
RANGE = "  range(input: ListTasksRangeInput) {\n"
CHANGES = "  changes({ userId, cursor, limit }: ListChangesInput) {\n"
CATCH = [
 ('READ COMMITTED', [("'repeatable read'", "'read committed'")]),
 ('격리 수준을 정하지 않음', [(".setIsolationLevel('repeatable read')", "")]),
 ('트랜잭션 없음', [(LEVEL, "read(this.db as any)")]),
 ('snapshot만 트랜잭션 밖', outside(SNAP)),
 ('range만 트랜잭션 밖', outside(RANGE)),
 ('changes만 트랜잭션 밖', outside(CHANGES)),
 ('range: 업무만 다른 연결', [(R_TASKS, db(R_TASKS))]),
 ('range: 프로젝트만 다른 연결', [(R_PROJECTS, db(R_PROJECTS))]),
 ('range: 커서만 다른 연결', [(R_CURSOR, db(R_CURSOR))]),
 ('range: 커서만 두 번째 스냅샷', [(R_CURSOR, "      const cursor = await this.inOneSnapshot((second) => currentSyncSeq(second, input.userId));\n")]),
 ('snapshot: 범위 업무만 다른 연결', [("store.listRange({", "new SqlTaskReader(this.db).listRange({")]),
 ('snapshot: 프로젝트 업무만 다른 연결', [("store.listByProject({", "new SqlTaskReader(this.db).listByProject({")]),
 ('snapshot: 업무 하나만 다른 연결', [("store.findById({", "new SqlTaskReader(this.db).findById({")]),
 ('snapshot: 프로젝트만 다른 연결', [(S_PROJECTS, db(S_PROJECTS))]),
 ('snapshot: 커서만 다른 연결', [(S_CURSOR, db(S_CURSOR))]),
 ('snapshot: 커서만 두 번째 스냅샷', [(S_CURSOR, "      const cursor = await this.inOneSnapshot((second) => currentSyncSeq(second, userId));\n")]),
 ('changes: 정리 seq만 다른 연결', [("prunedSyncSeq(trx, userId)", "prunedSyncSeq(this.db, userId)")]),
 ('changes: 페이지 끝만 다른 연결', [("nextChangeSeqs(trx, {", "nextChangeSeqs(this.db as any, {")]),
 ('changes: 페이지 끝의 업무 seq만 다른 연결', seqs_half('tasks')),
 ('changes: 페이지 끝의 프로젝트 seq만 다른 연결', seqs_half('projects')),
 ('changes: 커서만 다른 연결', [("(await currentSyncSeq(trx, userId))", "(await currentSyncSeq(this.db, userId))")]),
 ('changes: 업무만 다른 연결', [(C_TASKS, db(C_TASKS))]),
 ('changes: 프로젝트만 다른 연결', [(C_PROJECTS, db(C_PROJECTS))]),
 ('changes: 데이터만 두 번째 스냅샷', [(C_TASKS + C_PROJECTS, "      const { tasks, projects } = await this.inOneSnapshot(async (second) => ({ tasks: await new SqlTaskReader(second).changesSince(window), projects: await new SqlProjectReader(second).changesSince(window) }));\n")]),
]
ALL_R = R_TASKS + R_PROJECTS + R_CURSOR
def together(t, p, c): return f"      const [tasks, projects, cursor] = await Promise.all([new SqlTaskReader({t}).listRange(input), new SqlProjectReader({p}).listByUser(input.userId), currentSyncSeq({c}, input.userId)]);\n"
S_BOTH = S_PROJECTS + S_CURSOR
def s_together(p, c): return f"      const [projects, cursor] = await Promise.all([new SqlProjectReader({p}).listByUser(userId), currentSyncSeq({c}, userId)]);\n"
def c_together(t, p): return f"      const [tasks, projects] = await Promise.all([new SqlTaskReader({t}).changesSince(window), new SqlProjectReader({p}).changesSince(window)]);\n"
D = 'this.db'
RC = ("'repeatable read'", "'read committed'")
CATCH += [
 ('한꺼번에, range: 저마다 다른 연결', [(ALL_R, together(D, D, D))]),
 ('한꺼번에, range: READ COMMITTED', [(ALL_R, together('trx', 'trx', 'trx')), RC]),
 ('한꺼번에, range: 커서만 다른 연결', [(ALL_R, together('trx', 'trx', D))]),
 ('한꺼번에, range: 업무만 다른 연결', [(ALL_R, together(D, 'trx', 'trx'))]),
 ('한꺼번에, range: 프로젝트만 다른 연결', [(ALL_R, together('trx', D, 'trx'))]),
 ('한꺼번에, snapshot: 프로젝트와 커서가 다른 연결', [(S_BOTH, s_together(D, D))]),
 ('한꺼번에, snapshot: READ COMMITTED', [(S_BOTH, s_together('trx', 'trx')), RC]),
 ('한꺼번에, changes: 데이터 둘이 다른 연결', [(C_TASKS + C_PROJECTS, c_together(D, D))]),
 ('한꺼번에, changes: 프로젝트만 다른 연결', [(C_TASKS + C_PROJECTS, c_together('trx', D))]),
]
IMPORT = ("import type { Kysely, Transaction } from 'kysely';", "import { type Kysely, type Transaction, sql } from 'kysely';")
def first(text): return [IMPORT, (".execute(read);", ".execute(async (trx) => { await sql`" + text + "`.execute(trx); return read(trx); });")]
SAME = [
 ('한꺼번에, range: 한 스냅샷 안', [(ALL_R, together('trx', 'trx', 'trx'))]),
 ('한꺼번에, snapshot: 한 스냅샷 안', [(S_BOTH, s_together('trx', 'trx'))]),
 ('한꺼번에, changes: 한 스냅샷 안', [(C_TASKS + C_PROJECTS, c_together('trx', 'trx'))]),
 ('첫 문장이 set local', first('set local statement_timeout = 5000')),
 ('첫 문장이 set transaction', [IMPORT, (".setIsolationLevel('repeatable read').execute(read);", ".execute(async (trx) => { await sql`set transaction isolation level repeatable read`.execute(trx); return read(trx); });")]),
 ('첫 문장이 select 1', first('select 1')),
 ('바꾸지 않음', []),
 ('SERIALIZABLE', [("'repeatable read'", "'serializable'")]),
 ('읽기 전용 트랜잭션', [(".setIsolationLevel(", ".setAccessMode('read only').setIsolationLevel(")]),
 ('range: 프로젝트를 먼저 읽기', [(R_TASKS + R_PROJECTS, R_PROJECTS + R_TASKS)]),
 ('range: 커서를 맨 먼저 읽기', [(R_TASKS + R_PROJECTS + R_CURSOR, R_CURSOR + R_TASKS + R_PROJECTS)]),
 ('snapshot: 커서를 프로젝트보다 먼저', [(S_PROJECTS + S_CURSOR, S_CURSOR + S_PROJECTS)]),
 ('changes: 프로젝트를 먼저 읽기', [(C_TASKS + C_PROJECTS, C_PROJECTS + C_TASKS)]),
 ('changes: 페이지 끝을 프로젝트부터', [(SEQS, "[...(await seqsAfter('projects')), ...(await seqsAfter('tasks'))]")]),
]
for kind, group in (('잡아야 함', CATCH), ('통과해야 함', SAME)):
    for name, edits in group:
        count += 1
        if count % N != K: continue
        out = SRC
        for old, new in edits:
            assert out.count(old) == 1, (name, old, out.count(old))
            out = out.replace(old, new)
        assert out != SRC or not edits
        if TESTS == 'check': continue
        open(Y, 'w').write(out)
        try: r = subprocess.run(f'cd apps/bff && NO_COLOR=1 timeout 150 bun test {TESTS} 2>&1', shell=True, capture_output=True, text=True)
        finally: open(Y, 'w').write(SRC)
        failed = [l.split(':')[0].removeprefix('(fail) ') if 'sync-reader' in TESTS else l[:90] for l in r.stdout.splitlines() if l.startswith('(fail)')]
        ran = [l.strip() for l in r.stdout.splitlines() if l.strip().endswith((' pass', ' fail'))]
        print(f"## {kind} | {'실패' if r.returncode else '통과'} | {name} | {ran} | {failed}", flush=True)
if TESTS == 'check': print('edits ok', len(CATCH), len(SAME))
