import os
import subprocess
import sys

A = 'apps/bff/src/platform/db/app-login.ts'
C = 'apps/bff/src/platform/config.ts'
G = 'apps/bff/src/migrate.ts'
S = 'deploy/terraform/secrets.tf'
MAIN = 'deploy/terraform/main.tf'
E = 'deploy/k8s/overlays/production/external-secret.yaml'
J = 'deploy/k8s/base/bff-migrate-job.yaml'
P = 'scripts/ci/check-production-images.ts'
GRANT = "    await sql`grant tooday_app to ${sql.id(user)}`.execute(tx);\n"
ALTER = "    await sql`alter role ${sql.id(user)} login password ${sql.lit(scramVerifier(password))}`.execute(tx);\n"
ASSERT = "    await assertOnlyAppRole(tx, user);\n"
CREATE = "    if (rows.length === 0) await sql`create role ${sql.id(user)}`.execute(tx);\n"
MEMBERS = "      and array(select distinct m.roleid::regrole::text from pg_auth_members m where m.member = r.oid) = array['tooday_app']\n"
DEPENDS = """      and not exists (
        select from pg_shdepend d where d.refclassid = 'pg_authid'::regclass and d.refobjid = r.oid
      ) as "onlyAppRole"
"""
ENSURE = """  if (appLogin) {
    await ensureAppLogin(db, appLogin);
    logger.info('app_login_ready', { user: appLogin.user });
  }
"""
MIGRATE = "  const { applied } = await migrateToLatest(db);\n  logger.info('migrations_applied', { applied });\n"
LOADS = "const url = loadDatabaseUrl();\nconst appLogin = loadAppLogin();\n"
APP_URL = 'DATABASE_URL          = "postgres://tooday_app_1:${random_password.app_db.result}@'
OWNER_URL = 'DATABASE_URL = "postgres://${aws_db_instance.postgres.username}:${random_password.db.result}@'
ES_NEW = open(E).read().split('---\n', 1)[1]

BFF = {
    'baseline': [],
    'no-grant': [(A, GRANT, '')],
    'no-assert': [(A, ASSERT, '')],
    'assert-after-alter': [(A, ASSERT + ALTER, ALTER + ASSERT)],
    'no-transaction': [(A, 'await db.transaction().execute(async (tx) => {', 'await db.connection().execute(async (tx) => {')],
    'plain-password': [(A, 'sql.lit(scramVerifier(password))', 'sql.lit(password)')],
    'alter-only-new': [(A, ALTER, '    if (rows.length === 0) {\n' + ALTER + '    }\n')],
    'no-shdepend': [(A, DEPENDS, '      as "onlyAppRole"\n')],
    'shdepend-acl-only': [(A, 'd.refobjid = r.oid\n', "d.refobjid = r.oid and d.deptype = 'a'\n")],
    'shdepend-this-db-only': [(A, 'd.refobjid = r.oid\n', 'd.refobjid = r.oid and d.dbid <> 0\n')],
    'no-membership': [(A, MEMBERS, '')],
    'membership-not-distinct': [(A, 'select distinct m', 'select m')],
    'membership-contains': [(A, "r.oid) = array['tooday_app']", "r.oid) @> array['tooday_app']")],
    'no-rolsuper': [(A, 'r.rolsuper or ', '')],
    'no-rolcreaterole': [(A, 'r.rolcreaterole or ', '')],
    'no-rolcreatedb': [(A, 'r.rolcreatedb or ', '')],
    'no-rolreplication': [(A, 'r.rolreplication or ', '')],
    'no-rolbypassrls': [(A, ' or r.rolbypassrls', '')],
    'no-login': [(A, '} login password', '} password')],
    'always-create': [(A, CREATE, CREATE.replace('if (rows.length === 0) ', ''))],
    'config-production-optional': [(C, '    if (isProduction) throw new ConfigError(\'APP_DATABASE_URL', '    if (false) throw new ConfigError(\'APP_DATABASE_URL')],
    'config-any-password': [(C, '/^[!-~]+$/.test(login.password)', "login.password === ''")],
    'config-allow-space': [(C, '/^[!-~]+$/', '/^[ -~]+$/')],
    'config-empty-user': [(C, "login.user === '' || ", '')],
    'config-no-decode': [(C, 'password: decodeURIComponent(password)', 'password')],
    'config-user-no-decode': [(C, 'user: decodeURIComponent(username)', 'user: username')],
    'config-no-trim': [(C, 'const value = nonEmpty(env.APP_DATABASE_URL);\n', 'const value = env.APP_DATABASE_URL ?? null;\n')],
    'migrate-no-ensure': [(G, ENSURE, '')],
    'migrate-log-login': [(G, '{ user: appLogin.user }', '{ ...appLogin }')],
    'migrate-app-login-first': [(G, LOADS, 'const appLogin = loadAppLogin();\nconst url = loadDatabaseUrl();\n')],
    'migrate-ensure-before': [(G, MIGRATE + ENSURE, ENSURE + MIGRATE)],
}
IMAGES = {
    'baseline': [],
    'migrate-no-ensure': [(G, ENSURE, '')],
    'migrate-ensure-before': [(G, MIGRATE + ENSURE, ENSURE + MIGRATE)],
    'no-grant-no-assert': [(A, GRANT + ASSERT, '')],
    'job-without-app-url': [(P, 'const migrateEnv: Env = { DATABASE_URL, APP_DATABASE_URL: appDatabaseUrl.toString() };', 'const migrateEnv: Env = { DATABASE_URL };')],
    'app-with-owner-url': [(P, '  DATABASE_URL: appDatabaseUrl.toString(),', '  DATABASE_URL,')],
    'app-secret-is-owner': [(P, "appDatabaseUrl.username = 'tooday_app_1';\nappDatabaseUrl.password = newSecret();\n", '')],
}
TERRAFORM = {
    'baseline': [],
    'app-uses-owner': [(S, APP_URL, 'DATABASE_URL          = "postgres://${aws_db_instance.postgres.username}:${random_password.db.result}@')],
    'migrate-uses-app': [(S, OWNER_URL, 'DATABASE_URL = "postgres://tooday_app_1:${random_password.app_db.result}@')],
    'swapped': [(S, APP_URL, 'DATABASE_URL          = "postgres://${aws_db_instance.postgres.username}:${random_password.db.result}@'), (S, OWNER_URL, 'DATABASE_URL = "postgres://tooday_app_1:${random_password.app_db.result}@')],
    'app-shares-owner-password': [(S, 'tooday_app_1:${random_password.app_db.result}', 'tooday_app_1:${random_password.db.result}')],
    'migrate-gets-jwt': [(S, '${random_password.db.result}@${local.database_location}"\n', '${random_password.db.result}@${local.database_location}"\n    BFF_JWT_SECRET = random_password.jwt.result\n')],
    'no-tls': [(S, '?sslmode=verify-full', '')],
    'arn-missing': [(MAIN, ', aws_secretsmanager_secret.bff_migrate.arn]', ']')],
}
RENDER = {
    'baseline': [],
    'no-external-secret': [(E, '---\n' + ES_NEW, '')],
    'external-secret-wave-0': [(E, ES_NEW, ES_NEW.replace('"-1"', '"0"'))],
    'job-secret-name-typo': [(J, 'name: bff-migrate-secrets', 'name: bff-migrate-secret')],
    'job-app-secret-name-typo': [(J, '                  name: bff-secrets\n', '                  name: bff-secret\n')],
}

BFF_TEST = 'cd apps/bff && bun test src/platform/db/app-login.test.ts src/platform/config.test.ts src/migrate.test.ts'
SQL = 'docker exec $PG psql -U postgres -d postgres -q -c'
IMAGE_TEST = f'''{SQL} "drop database if exists tooday_test with (force)" && {SQL} "create database tooday_test" \
&& {SQL} "drop role if exists tooday_app_1" && {SQL} "drop role if exists tooday_app" \
&& docker build -q -f apps/bff/Dockerfile -t tooday-bff . && bun scripts/ci/check-production-images.ts tooday-bff tooday-web'''
TF_TEST = 'cd deploy/terraform && terraform test -filter=tests/database_secrets.tftest.hcl'
RENDER_TEST = '''kustomize build deploy/k8s/overlays/production > $RUNNER_TEMP/mut.yaml || exit 1
bun scripts/ci/check-argocd-sync-order.ts $RUNNER_TEMP/mut.yaml; a=$?
bun scripts/ci/check-workload-config-references.ts $RUNNER_TEMP/mut.yaml $RUNNER_TEMP/kubernetes-openapi.json; b=$?
[ $a = 0 ] && [ $b = 0 ]'''
SUITES = {'bff': (BFF, BFF_TEST), 'images': (IMAGES, IMAGE_TEST), 'terraform': (TERRAFORM, TF_TEST), 'render': (RENDER, RENDER_TEST)}
KEEP = {
    'bff': ('(fail)',),
    'images': ('::error::', '1. ', '2. ', '7. '),
    'terraform': ('Error:', 'Success', 'Failure', '앱의', '마이그레이션의'),
    'render': ('::error::',),
}

mutations, command = SUITES[sys.argv[1]]
for name, changes in mutations.items():
    originals = {path: open(path).read() for path, _, _ in changes}
    texts = dict(originals)
    for path, old, new in changes:
        assert texts[path].count(old) == 1, (name, texts[path].count(old))
        texts[path] = texts[path].replace(old, new)
    for path, text in texts.items():
        open(path, 'w').write(text)
    result = subprocess.run(['bash', '-c', command], capture_output=True, text=True, env=os.environ)
    lines = (result.stdout + result.stderr).splitlines()
    totals = [line.strip() for line in lines if line.strip().endswith((' pass', ' fail', ' errors', ' error'))]
    print(f'== {name}: exit {result.returncode} {totals}')
    for line in [line for line in lines if any(key in line for key in KEEP[sys.argv[1]])][:14]:
        print('   ', line[:260])
    sys.stdout.flush()
    for path, text in originals.items():
        open(path, 'w').write(text)
