python3 - <<'PY'
p='apps/web/src/entities/task/server-cache.ts'; s=open(p).read()
a="      scopes.clear();\n      await db.cleanup();"
assert s.count(a)==1
open(p,'w').write(s.replace(a,"      await db.cleanup();\n      scopes.clear();"))
PY
