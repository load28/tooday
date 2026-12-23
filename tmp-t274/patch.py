import sys
F = 'apps/web/src/entities/task/held-scopes.ts'
C = 'apps/web/src/entities/task/server-cache.ts'
P = {
 'old-mark': (F, "      entry.loaded = true;\n    }).finally", "      const now = held.get(scopeKey(entry.scope));\n      if (now) now.loaded = true;\n    }).finally"),
 'no-delete': (C, "              holds.delete(subset);\n", ""),
}
for name in sys.argv[1:]:
    path, old, new = P[name]; src = open(path).read(); assert src.count(old) == 1
    open(path, 'w').write(src.replace(old, new))
