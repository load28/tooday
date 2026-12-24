import sys; sys.path.insert(0, 'rv370')
from lib import *
A = 'apps/bff/' + D; S = 'apps/bff/src/platform/db/sync.ts'
M = [
 ('sql page starts at cursor', A+'sql/sync-reader.ts', 'const pageStart = Math.max(cursor, prunedSeq);', 'const pageStart = cursor;'),
 ('sql hasMore always false', A+'sql/sync-reader.ts', 'hasMore: pageEnd !== undefined', 'hasMore: false'),
 ('sql snapshot of a project ignores kind', A+'sql/sync-reader.ts', "if (scope.kind === 'project') tasks = await store.listByProject({ userId, projectId: scope.projectId });\n", ''),
 ('sql read committed', A+'sql/sync-reader.ts', "'repeatable read'", "'read committed'"),
 ('sql seqs of any user', A+'sql/sync-reader.ts', "      .distinct()\n      .where('user_id', '=', userId)\n", '      .distinct()\n'),
 ('sql counts include unassigned', A+'sql/tasks.ts', "      .where('project_id', 'is not', null)\n", ''),
 ('sql overdue includes the day', A+'sql/tasks.ts', ".where('date', '<', before)", ".where('date', '<=', before)"),
 ('sql update keeps version', A+'sql/tasks.ts', "          version: eb('version', '+', 1),\n          updated_at", "          version: eb('version', '+', 0),\n          updated_at"),
 ('sql patch drops projectId', A+'sql/tasks.ts', "(projectId === undefined ? {} : { project_id: projectId })", "(projectId ? { project_id: projectId } : {})"),
 ('sql quota counts deleted', A+'sql/create-row.ts', "    .where('user_id', '=', userId)\n    .where('deleted_at', 'is', null)\n", "    .where('user_id', '=', userId)\n"),
 ('sql position across tables', A+'sql/create-row.ts', "lastPosition(trx, table, userId)", "lastPosition(trx, 'tasks', userId)"),
 ('sql project lookup of any user', A+'sql/projects.ts', "      .where('user_id', '=', userId)\n      .where('id', '=', id)\n", "      .where('id', '=', id)\n"),
 ('sql prune does not raise seq', A+'sql/tombstones.ts', 'greatest(u.sync_pruned_seq, m.max_seq)', 'u.sync_pruned_seq'),
 ('sync lock is not taken', S, 'select pg_advisory_xact_lock(hashtext(${userId})) from users', 'select 1 from users'),
 ('sync expiry off by one', S, 'cursor < prunedSeq', 'cursor <= prunedSeq'),
 ('sync page end counts repeats', S, '[...new Set(seqs)]', '[...seqs]'),
 ('memory quota before replay', A+'memory/create-row.ts', '  if (existing) {', "  if (liveRowsOf(rows, userId).length >= quota) throw new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED);\n  if (existing) {"),
 ('memory references before quota', A+'memory/create-row.ts', '  if (liveRowsOf(rows, userId)', '  assertReferences?.();\n  if (liveRowsOf(rows, userId)'),
 ('memory remove again', A+'memory/tasks.ts', '    if (row.deletedAt !== null) return;\n', ''),
 ('memory sorts by date only', A+'memory/tasks.ts', ' || a.startAt.localeCompare(b.startAt)', ''),
 ('memory live row of any user', A+'memory/database.ts', 'return row?.userId === userId && row.deletedAt === null ? row : undefined;', 'return row?.deletedAt === null ? row : undefined;'),
 ('memory seq shared by users', A+'memory/database.ts', 'this.syncSeqs.set(userId, seq);', "for (const id of [userId, ...this.syncSeqs.keys()]) this.syncSeqs.set(id, seq);"),
 ('memory window has no end', A+'memory/database.ts', ' && row.syncSeq <= upTo', ''),
 ('memory projects by id', A+'memory/projects.ts', 'a.position < b.position ? -1 : a.position > b.position ? 1 : ', ''),
]
for n, f, a, b in M: assert open(f).read().count(a) == 1, (n, open(f).read().count(a))
if 'check' in sys.argv: sys.exit(print(len(M), 'anchors ok'))
REST = ['src/platform/db/sync.test.ts', D+'tombstone.test.ts', D+'sql/sync-reader.test.ts', D+'sql/project-owner.test.ts', D+'memory/sync-reader.test.ts', D+'memory/tombstones.test.ts', 'src/task-sync.test.ts']
print('rest without mutation', line(run(REST)))
same = caught = 0
for n, f, a, b in M:
    s = open(f).read(); open(f, 'w').write(s.replace(a, b))
    try:
        o, w = run(OLD), run(NEW)
        eq = o['bad'] == w['bad'] and o['names'] == w['names']; same += eq; caught += bool(w['bad'])
        extra = '' if w['bad'] else ' | others: ' + str(dict(run(REST)['bad']))
        print(('SAME' if eq else 'DIFF'), n, sum(o['bad'].values()), sum(w['bad'].values()), extra, '' if eq else (dict(o['bad']-w['bad']), dict(w['bad']-o['bad'])), flush=True)
    finally: open(f, 'w').write(s)
print('same', same, 'of', len(M), 'caught', caught)
