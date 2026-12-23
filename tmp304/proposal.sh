set -u
python3 - <<'PY'
p='apps/bff/src/platform/db/job-lock.test.ts'; s=open(p).read()
a="""          await insertEvent(tx, 'before stop');
          stopping.abort(reason);
"""
b="""          const inserting = insertEvent(tx, 'before stop');
          stopping.abort(reason);
          await inserting;
"""
assert s.count(a)==1; open(p,'w').write(s.replace(a,b))
PY
cd apps/bff
t() { bun test src/platform/db/job-lock.test.ts > /tmp/o 2>&1; echo "RESULT proposal $1 exit=$?"; grep -a '^(fail)' /tmp/o | head -2; }
t clean; t clean; t clean
python3 - <<'PY'
p='src/platform/db/job-lock.ts'; s=open(p).read()
a='transformResult: async ({ result }) => result,'; assert s.count(a)==1
open(p,'w').write(s.replace(a,'transformResult: async ({ result }) => {\n      stopping.throwIfAborted();\n      return result;\n    },'))
PY
t mutant
git checkout -q src/platform/db/job-lock.ts
sed -i 's/      stopping.throwIfAborted();//' src/platform/db/job-lock.ts; t never-refuses
