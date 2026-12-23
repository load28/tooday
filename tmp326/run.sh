#!/usr/bin/env bash
set -euo pipefail
cd apps/bff
t() { NO_COLOR=1 bun test src/modules/task/adapters/adapters.test.ts 2>&1 | grep -E '^\(fail\)|^ *[0-9]+ (pass|fail)' || true; }
D=src/modules/task/adapters
echo "## 제안한 테스트, 제품 코드 그대로"; t
sed -i "s/.orderBy('position', 'desc')/.orderBy('position', 'asc')/" $D/sql/create-row.ts; git diff --stat -- $D/sql; echo "## 첫 행 뒤에 붙이기, 제안한 테스트"; t
git show 8dd84cf:apps/bff/$D/adapters.test.ts > /tmp/now.ts; cp $D/adapters.test.ts /tmp/new.ts; cp /tmp/now.ts $D/adapters.test.ts; echo "## 첫 행 뒤에 붙이기, 지금 테스트"; t
git checkout -q -- $D/sql
for f in tasks projects; do
  sed -i "s/          .where('id', '=', clientId)/          .where('id', '=', clientId).where('user_id', '=', userId)/" $D/sql/$f.ts; git diff --stat -- $D/sql
  echo "## $f 찾기가 자기 것만, 지금 테스트"; cp /tmp/now.ts $D/adapters.test.ts; t
  echo "## $f 찾기가 자기 것만, 제안한 테스트"; cp /tmp/new.ts $D/adapters.test.ts; t
  git checkout -q -- $D/sql
done
