import sys
path, variant = sys.argv[1:]
s = open(path).read()
def rep(a, b, last=False):
    global s
    assert a in s, a
    i = s.rindex(a) if last else s.index(a)
    s = s[:i] + b + s[i+len(a):]
applied = "expect(await migrateToLatest(db)).toEqual({ applied: await allMigrationNames() });"
if variant == 'assert':
    rep(applied, "expect(await migrateToLatest(db)).toEqual({ applied: [] });", last=True)
    rep("expect(await tableExists(db, 'half_table')).toBe(false);", "expect(await tableExists(db, 'half_table')).toBe(true);")
elif variant == 'hang-cic':
    rep("      buildIndex.open();\n", "")
elif variant == 'hang-snapshot':
    rep("        await olderSnapshot.query('commit');\n", "")
elif variant == 'hang-role':
    rep(applied, applied + "\n      await sql`select pg_sleep(30)`.execute(db);", last=True)
elif variant == 'hang-create':
    rep("  await withAdmin((client) => client.query(`create database ${pg.escapeIdentifier(name)}`));\n",
        "  await withAdmin((client) => client.query(`create database ${pg.escapeIdentifier(name)}`));\n  if (!hung) { hung = true; await Bun.sleep(5_300); }\n")
    rep("async function scratchDatabaseUrl", "let hung = false;\n\nasync function scratchDatabaseUrl")
else:
    assert variant == 'none'
open(path, 'w').write(s)
