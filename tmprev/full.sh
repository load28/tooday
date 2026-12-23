set -uo pipefail
names() { grep -E "^\((pass|fail|skip|todo)\)" "$1" | sed -E 's/ \[[0-9.]+m?s\]$//' | sort; }
scripts/ci/bff-test-no-skip.sh > /tmp/new.log 2>&1; tail -1 /tmp/new.log; names /tmp/new.log > /tmp/b
git checkout a22bf150 -- apps/bff/src
scripts/ci/bff-test-no-skip.sh > /tmp/old.log 2>&1; tail -1 /tmp/old.log; names /tmp/old.log > /tmp/a
wc -l /tmp/a /tmp/b; diff /tmp/a /tmp/b && echo '이름과 결과가 같다'; exit 0
