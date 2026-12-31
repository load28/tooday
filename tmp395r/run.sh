#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PWD/apps/bff/node_modules/.bin:$PATH
git fetch -q --depth=1 origin main; 
case $1 in
matrix) cp apps/bff/src/app.ts /tmp/pr.ts
  (cd apps/bff && bun test src/tmp395r.test.ts > /tmp/pr.txt 2>&1); git checkout -q FETCH_HEAD -- apps/bff/src/app.ts; grep -c maxAge apps/bff/src/app.ts
  (cd apps/bff && bun test src/tmp395r.test.ts > /tmp/main.txt 2>&1); grep -hE '^N\||rror|pass|fail' /tmp/pr.txt /tmp/main.txt | head
  grep '^R|' /tmp/pr.txt > /tmp/a; grep '^R|' /tmp/main.txt > /tmp/b
  echo "M|줄 $(wc -l < /tmp/a) $(wc -l < /tmp/b), 다른 줄 $(diff /tmp/a /tmp/b | grep -c '^<'), max-age만 빼면 다른 줄 $(diff <(sed 's/access-control-max-age=7200 ; //' /tmp/a) /tmp/b | grep -c '^[<>]')"
  echo "M|max-age가 있는 OPTIONS $(grep '^R|OPTIONS' /tmp/a | grep -c max-age=7200)/$(grep -c '^R|OPTIONS' /tmp/a), 실제 요청 $(grep -v '^R|OPTIONS' /tmp/a | grep -c max-age=7200)"
  echo "M|상태 $(sed -E 's/^R\|([A-Z]+).*:: ([0-9]+) .*/\1 \2/' /tmp/a | sort | uniq -c | tr '\n' ',')"
  grep -E 'OPTIONS /trpc/task.update.* m=POST h=content-type ::|OPTIONS /sync.*o=http://localhost:3000 m=GET h= ::|GET /.*o=(http://localhost:3000|https://evil.example) a=Cookietooday_access|POST auth.refresh o=(http://localhost:3000|https://evil.example) a=Cookietooday_acc' /tmp/a | sed 's/^R/M/' ;;
mut) python3 tmp395r/mut.py T395 ;;
chrome) (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); google-chrome --version
  cp apps/bff/src/app.ts /tmp/pr.ts
  for v in main T395; do [ $v = T395 ] && cp /tmp/pr.ts apps/bff/src/app.ts || git checkout -q FETCH_HEAD -- apps/bff/src/app.ts; echo "M|$v maxAge 줄 $(grep -c 'maxAge:' apps/bff/src/app.ts)"
  VARIANT=$v timeout 300 bun test ./tmp395r/mine.test.ts 2>&1 | grep -E 'M\||rror|fail'; done ;;
esac
exit 0
