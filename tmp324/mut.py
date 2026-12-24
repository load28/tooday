import os, subprocess, sys
V, K, N = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
M = 'apps/bff/src/modules/task/'
T, P, Y, X, R = M+'adapters/sql/tasks.ts', M+'adapters/sql/projects.ts', M+'adapters/sql/sync-reader.ts', M+'adapters/memory.ts', M+'router.ts'
S = 'apps/bff/src/platform/db/sync.ts'
TC = "      .select(TASK_CHANGE_COLUMNS)\n      .where('user_id', '=', userId)\n"
PC = "      .select([...PROJECT_COLUMNS, 'sync_seq', 'deleted_at'])\n      .where('user_id', '=', userId)\n"
U = "      .where('sync_seq', '<=', upTo)\n"
UT = ' && record.syncSeq <= upTo' if V == 'main' else ''
F = "      .filter((record) => record.userId === userId && record.syncSeq > cursor%s)\n      .sort(bySyncSeq)\n      .map((record) => ({ ...%s(record)"
def mem(kind, cond): return (X, F % (UT, kind), (F % (UT, kind)).replace('record.userId === userId && record.syncSeq > cursor', cond))
OWN = 'record.userId === userId && '
LR = "      .where('user_id', '=', userId)\n      .where('deleted_at', 'is', null)\n      .where('date', '>=', from)\n      .where('date', '<=', to)\n      .orderBy('date')\n      .orderBy('start_at')\n"
ML = "record.userId === userId && !record.deleted && record.date >= from && record.date <= to"
HALF = "      .where((eb) => eb.or([eb('user_id', '=', userId), eb('deleted_at', 'is not', null)]))\n"
MUTANTS = [
('SQL 업무 델타가 커서를 포함', (T, ".where('sync_seq', '>', cursor)", ".where('sync_seq', '>=', cursor)")),
('SQL 업무 델타가 upTo를 안 봄', (T, U, '')),
('SQL 업무 델타가 upTo를 뺌', (T, U, U.replace('<=', '<'))),
('SQL 업무 델타가 지운 것을 뺌', (T, U, U+"      .where('deleted_at', 'is', null)\n")),
('SQL 업무 델타 순서 거꾸로', (T, "      .orderBy('sync_seq')\n", "      .orderBy('sync_seq', 'desc')\n")),
('SQL 프로젝트 델타가 커서를 포함', (P, ".where('sync_seq', '>', cursor)", ".where('sync_seq', '>=', cursor)")),
('SQL 프로젝트 델타가 upTo를 안 봄', (P, U, '')),
('SQL 프로젝트 델타가 upTo를 뺌', (P, U, U.replace('<=', '<'))),
('SQL 프로젝트 델타 순서 거꾸로', (P, "      .orderBy('sync_seq')\n", "      .orderBy('sync_seq', 'desc')\n")),
('SQL 델타의 커서가 그대로', (Y, "upTo: pageEnd ?? (await currentSyncSeq(trx, userId))", "upTo: pageEnd ?? cursor")),
('SQL 다시 지우기', (T, "      if (owned.deleted_at !== null) return;\n", "")),
('SQL 실패한 update가 seq를 씀', (T, "      if (!row) throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);\n      return toTask(row);\n    });\n", "      return row ? toTask(row) : null;\n    }).then((task) => { if (!task) throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND); return task; });\n")),
('메모리 업무 델타가 커서를 포함', mem('toTask', OWN+'record.syncSeq >= cursor')),
('메모리 프로젝트 델타가 커서를 포함', mem('toProject', OWN+'record.syncSeq >= cursor')),
('메모리 업무 델타가 지운 것을 뺌', mem('toTask', OWN+'!record.deleted && record.syncSeq > cursor')),
('메모리 델타가 페이지 끝을 안 봄', (X, 'change.syncSeq <= upTo;', 'change.syncSeq <= upTo || true;')),
('메모리 델타 순서 거꾸로', (X, 'return a.syncSeq - b.syncSeq;', 'return b.syncSeq - a.syncSeq;')),
('메모리 커서가 하나 적음', (X, "return this.counter.current(userId);", "return Math.max(0, this.counter.current(userId) - 1);")),
('메모리 다시 지우기', (X, "    if (record.deleted) return;\n", "")),
('인사이트가 이번 기간만 읽음', (R, "from: previous.from, to: current.to", "from: current.from, to: current.to")),
('인사이트가 오늘까지 읽음', (R, "from: previous.from, to: current.to", "from: previous.from, to: today")),
('SQL listRange가 끝 날을 뺌', (T, LR, LR.replace("'<=', to", "'<', to"))),
('SQL listRange가 첫 날을 뺌', (T, LR, LR.replace("'>=', from", "'>', from"))),
('SQL listRange가 완료를 뺌', (T, LR, LR.replace("      .orderBy('date')", "      .where('status', '!=', 'done')\n      .orderBy('date')"))),
('SQL listRange가 지운 것을 넣음', (T, LR, LR.replace("      .where('deleted_at', 'is', null)\n", ""))),
('SQL listRange가 시작 시각 순이 아님', (T, LR, LR.replace("      .orderBy('start_at')\n", "      .orderBy('start_at', 'desc')\n"))),
('메모리 listRange가 완료를 뺌', (X, ML, ML+" && record.status !== 'done'")),
('메모리 listRange가 끝 날을 뺌', (X, ML, ML.replace('<= to', '< to'))),
('메모리 listRange가 지운 것을 넣음', (X, ML, ML.replace(' && !record.deleted', ''))),
('격리: SQL 업무 델타', (T, TC, "      .select(TASK_CHANGE_COLUMNS)\n")),
('격리: SQL 업무 델타의 tombstone만', (T, TC, "      .select(TASK_CHANGE_COLUMNS)\n"+HALF)),
('격리: SQL 프로젝트 델타', (P, PC, PC.replace("      .where('user_id', '=', userId)\n", ""))),
('격리: SQL 페이지를 끊는 번호', (Y, "      .distinct()\n      .where('user_id', '=', userId)\n", "      .distinct()\n")),
('격리: SQL 정리 seq', (S, "selectFrom('users').select('sync_pruned_seq').where('id', '=', userId)", "selectFrom('users').select('sync_pruned_seq').orderBy('sync_pruned_seq', 'desc')")),
('격리: SQL 현재 seq', (S, "selectFrom('sync_counters').select('seq').where('user_id', '=', userId)", "selectFrom('sync_counters').select('seq').orderBy('seq', 'desc')")),
('격리: SQL listRange', (T, LR, LR.replace("      .where('user_id', '=', userId)\n", ""))),
('격리: SQL listByProject', (T, "      .where('user_id', '=', userId)\n      .where('project_id', '=', projectId)\n", "      .where('project_id', '=', projectId)\n")),
('격리: SQL 업무 findById', (T, "      .where('user_id', '=', userId)\n      .where('id', '=', id)\n      .where('deleted_at', 'is', null)\n      .executeTakeFirst()", "      .where('id', '=', id)\n      .where('deleted_at', 'is', null)\n      .executeTakeFirst()")),
('격리: SQL 프로젝트 목록', (P, "      .where('user_id', '=', userId)\n      .where('deleted_at', 'is', null)\n      .orderBy('position')", "      .where('deleted_at', 'is', null)\n      .orderBy('position')")),
('격리: 메모리 업무 델타', mem('toTask', 'record.syncSeq > cursor')),
('격리: 메모리 업무 델타의 tombstone만', mem('toTask', '(record.userId === userId || record.deleted) && record.syncSeq > cursor')),
('격리: 메모리 프로젝트 델타', mem('toProject', 'record.syncSeq > cursor')),
('격리: 메모리 정리 seq', (X, "return this.pruned.get(userId) ?? 0;", "return Math.max(0, ...this.pruned.values());")),
('격리: 메모리 현재 seq', (X, "return this.seqs.get(userId) ?? 0;", "return Math.max(0, ...this.seqs.values());")),
('격리: 메모리 listRange', (X, ML, ML.replace('record.userId === userId && ', ''))),
('격리: 메모리 프로젝트 목록', (X, "      .filter((record) => record.userId === userId && !record.deleted)\n      .sort(byPosition)", "      .filter((record) => !record.deleted)\n      .sort(byPosition)")),
('메모리 델타의 upTo 거르기(main에만 있음)', None if V != 'main' else (X, ' && record.syncSeq <= upTo)', ')')),
('한 스냅샷으로 읽지 않음', (Y, "return this.db.transaction().setIsolationLevel('repeatable read').execute(read);", "return this.db.transaction().execute(read);")),
]
def test():
    r = subprocess.run('timeout -k 5 150 bun test src/modules/task src/app.test.ts', cwd='apps/bff', shell=True, capture_output=True, text=True, env={**os.environ, 'NO_COLOR': '1'})
    out = (r.stdout + r.stderr).splitlines()
    return r.returncode, sorted({l.strip()[:140] for l in out if '(fail)' in l}), [l.strip() for l in out if l.strip().endswith((' pass', ' fail'))]
if K == 0: print(f'## [{V}] 기준', test(), flush=True)
for i, (name, m) in enumerate(MUTANTS):
    if i % N != K or m is None: continue
    file, old, new = m
    src = open(file).read()
    if old not in src: print(f'## [{V}] 못 찾음: {name}', flush=True); continue
    open(file, 'w').write(src.replace(old, new))
    code, bad, _ = test()
    open(file, 'w').write(src)
    print(f"## [{V}] {'잡음' if code else '살아남음'}: {name} | {len(bad)} | {' // '.join(b.split(' > ',1)[-1] for b in bad[:3])}", flush=True)
