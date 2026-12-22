import subprocess
import sys

SQL = 'apps/bff/src/modules/auth/adapters/sql.ts'
MEMORY = 'apps/bff/src/modules/auth/adapters/memory.ts'
SQL_CALL = "    const valid = await verifyPasswordUniformly(password, row?.password_hash ?? null, this.hasher);\n"
MEMORY_CALL = "    const valid = await verifyPasswordUniformly(password, passwordHash, this.hasher);\n"

MUTATIONS = {
    'baseline': None,
    'sql-early-return': (SQL, SQL_CALL, "    if (!row) return null;\n" + SQL_CALL),
    'memory-early-return': (MEMORY, MEMORY_CALL, "    if (!record) return null;\n" + MEMORY_CALL),
    'sql-empty-hash': (SQL, SQL_CALL, SQL_CALL.replace("?? null", "?? ''")),
    'memory-empty-hash': (MEMORY, MEMORY_CALL, MEMORY_CALL.replace("password, passwordHash,", "password, passwordHash ?? '',")),
    'sql-not-awaited': (SQL, SQL_CALL, "    if (!row) {\n      void verifyPasswordUniformly(password, null, this.hasher).catch(() => {});\n      return null;\n    }\n" + SQL_CALL),
    'memory-not-awaited': (MEMORY, MEMORY_CALL, "    if (!record) {\n      void verifyPasswordUniformly(password, null, this.hasher).catch(() => {});\n      return null;\n    }\n" + MEMORY_CALL),
    'sql-unbounded-hasher': (SQL, SQL_CALL, "    if (!row) {\n      await verifyPasswordUniformly(password, null);\n      return null;\n    }\n" + SQL_CALL),
    'sql-twice': (SQL, SQL_CALL, "    if (!row) await verifyPasswordUniformly(password, null, this.hasher);\n" + SQL_CALL),
    'sql-swallow': (SQL, SQL_CALL, "    if (!row) {\n      await verifyPasswordUniformly(password, null, this.hasher).catch(() => false);\n      return null;\n    }\n" + SQL_CALL),
}

for name, change in MUTATIONS.items():
    if change is not None:
        path, old, new = change
        original = open(path).read()
        assert original.count(old) == 1, name
        open(path, 'w').write(original.replace(old, new))
    result = subprocess.run(['bun', 'test', 'src/modules/auth', 'src/resource-protection.test.ts'], cwd='apps/bff', capture_output=True, text=True)
    lines = (result.stdout + result.stderr).splitlines()
    failed = [line for line in lines if line.startswith('(fail)')]
    totals = [line.strip() for line in lines if line.strip().endswith((' pass', ' fail', ' skip'))]
    print(f'== {name}: exit {result.returncode} {totals}')
    for line in failed[:12]:
        print('   ', line)
    sys.stdout.flush()
    if change is not None:
        open(path, 'w').write(original)
