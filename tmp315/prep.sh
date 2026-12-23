set -euo pipefail
BASE=725dd99a1171b1eb46ef55bbdef1ee77c243aa64
D=apps/web/src/entities/task
mkdir -p apps/web/src/tmp315/old
for f in insights summaries; do git show "$BASE:$D/$f.ts" > "apps/web/src/tmp315/old/$f.ts"; done
for f in aggregates server-cache; do cp "$D/$f.ts" "apps/web/src/tmp315/old/$f.ts"; done
sed -i -E "s#'@/entities/task/(insights|summaries|aggregates)'#'@/tmp315/old/\1'#" apps/web/src/tmp315/old/aggregates.ts apps/web/src/tmp315/old/server-cache.ts
grep -n "tmp315/old" apps/web/src/tmp315/old/*.ts
cp tmp315/*.test.ts.txt apps/web/src/tmp315/ 2>/dev/null || true
cp tmp315/world.ts.txt apps/web/src/tmp315/world.ts
for f in apps/web/src/tmp315/*.txt; do mv "$f" "${f%.txt}"; done
ls -R apps/web/src/tmp315
