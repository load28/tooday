set -uo pipefail
export NO_COLOR=1
S=apps/web/src/entities/task/server-cache.ts
model() { (cd apps/web && node_modules/.bin/vitest run src/entities/task/tmpr285m.test.ts $@ 2>&1 | grep -E '^RESULT|^COUNTS|AssertionError|TypeError|×|Tests '); }
case "$1" in
  detail) DETAIL=1 model ;;
  nb-now) NOBROKEN=1 model ;;
  nb-before) git show f422215:$S > $S; NOBROKEN=1 model ;;
  nn-now) NOBROKEN=1 NOEXPIRE=1 model ;;
  nn-before) git show f422215:$S > $S; NOBROKEN=1 NOEXPIRE=1 model ;;
esac
