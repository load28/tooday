import subprocess
import sys

PATH = 'apps/bff/src/platform/db/app-login.ts'
GRANT = "    await sql`grant tooday_app to ${sql.id(user)}`.execute(tx);\n"
ALTER = "    await sql`alter role ${sql.id(user)} login password ${sql.lit(scramVerifier(password))}`.execute(tx);\n"
CREATE = "    if (rows.length === 0) await sql`create role ${sql.id(user)}`.execute(tx);\n"
MEMBERS = "      and array(select m.roleid::regrole::text from pg_auth_members m where m.member = r.oid) = array['tooday_app']\n"
DEPENDS = """      and not exists (
        select from pg_shdepend d where d.refclassid = 'pg_authid'::regclass and d.refobjid = r.oid
      ) as "onlyAppRole"
"""

MUTATIONS = {
    'baseline': None,
    'no-grant': (GRANT, ''),
    'no-assert': ("    await assertOnlyAppRole(tx, user);\n", ''),
    'no-transaction': ("await db.transaction().execute(async (tx) => {", "await db.connection().execute(async (tx) => {"),
    'plain-password': ("sql.lit(scramVerifier(password))", "sql.lit(password)"),
    'alter-only-new': (ALTER, "    if (rows.length === 0) {\n" + ALTER + "    }\n"),
    'no-shdepend': (DEPENDS, '      as "onlyAppRole"\n'),
    'no-membership': (MEMBERS, ''),
    'no-attributes': ("not (r.rolsuper or r.rolcreaterole or r.rolcreatedb or r.rolreplication or r.rolbypassrls)", "true"),
    'no-login': ("} login password", "} password"),
    'always-create': (CREATE, CREATE.replace("if (rows.length === 0) ", "")),
}

for name, change in MUTATIONS.items():
    original = open(PATH).read()
    if change is not None:
        old, new = change
        assert original.count(old) == 1, name
        open(PATH, 'w').write(original.replace(old, new))
    result = subprocess.run(['bun', 'test', 'src/platform/db/app-login.test.ts'], cwd='apps/bff', capture_output=True, text=True)
    lines = (result.stdout + result.stderr).splitlines()
    totals = [line.strip() for line in lines if line.strip().endswith((' pass', ' fail', ' error', ' errors'))]
    print(f'== {name}: exit {result.returncode} {totals}')
    for line in [line for line in lines if line.startswith('(fail)') or (name == 'baseline' and 'rror' in line)][:12]:
        print('   ', line)
    sys.stdout.flush()
    open(PATH, 'w').write(original)
