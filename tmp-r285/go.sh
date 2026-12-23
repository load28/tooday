set -uo pipefail
export NO_COLOR=1
S=apps/web/src/entities/task/server-cache.ts
model() { (cd apps/web && node_modules/.bin/vitest run src/entities/task/tmpr285m.test.ts $@ 2>&1 | grep -E '^RESULT|^COUNTS|AssertionError|TypeError|×|Tests '); }
case "$1" in
  now) model src/features/insights/tmpr285u.test.tsx ;;
  before) git show f422215:$S > $S; model ;;
  swapped) python3 - "$S" <<'PY'
import sys
p=sys.argv[1]; s=open(p).read(); a="    aggregatesOutdated ||= delta.projects.some(isUnreportedProject) || delta.tasks.some(isUnreported);\n"; b="    recordVersions(delta.tasks);\n"
assert a+b in s; open(p,'w').write(s.replace(a+b,b+a))
PY
    model ;;
  lowered) sed -i 's/const unreported = changes.filter(isUnreported);/const unreported = changes;/' $S; git diff --stat; model ;;
  mutate) rm apps/web/src/entities/task/tmpr285m.test.ts apps/web/src/features/insights/tmpr285u.test.tsx; python3 tmp-r285/mutate.py ;;
esac
