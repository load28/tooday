import sys
A = 'apps/bff/src/platform/db/app-login.ts'
J = 'apps/bff/src/migrate.ts'
M = {
    'baseline': None,
    'reopen-login': (A, "alter role ${sql.id(user)} connection limit ${sql", "alter role ${sql.id(user)} login connection limit ${sql"),
    'always-alter': (A, " and rolconnlimit <> ${APP_LOGIN_CONNECTION_LIMIT}", ""),
    'only-unlimited-or-higher': (A, "rolconnlimit <> ${APP_LOGIN_CONNECTION_LIMIT}", "(rolconnlimit < 0 or rolconnlimit > ${APP_LOGIN_CONNECTION_LIMIT})"),
    'swallow-failure': (J, "await limitExistingAppLogins(db);", "await limitExistingAppLogins(db).catch(() => {});"),
}
m = M[sys.argv[1]]
if m:
    f, a, b = m
    s = open(f).read()
    assert s.count(a) == 1, (sys.argv[1], s.count(a))
    open(f, 'w').write(s.replace(a, b))
