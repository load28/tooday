#!/bin/bash
id="$1"; expect="$2"
python3 .t244/mutate.py "$id" || { echo "RESULT $id: 변이를 적용하지 못했다"; exit 1; }
git diff --stat HEAD
for app in bff web; do
  docker build -q -f apps/$app/Dockerfile -t tooday-$app . || { echo "RESULT $id: $app 빌드 실패"; exit 1; }
done
[ -f .t244/stop-postgres ] && docker stop "$PG_ID"
set +e
bun scripts/ci/check-production-images.ts $(cat .t244/args 2>/dev/null || echo tooday-bff tooday-web) > out.txt 2>&1
code=$?
cat out.txt
grep -E '^::error' out.txt | sed "s/^::error::/RESULT $id ($code): /"
echo "RESULT $id: 종료 코드 $code, 64자 16진수 줄 $(grep -cE '[0-9a-f]{64}' out.txt), 남은 컨테이너 $(docker ps -aq --filter label=tooday-production-image-check | wc -l)"
if [ "$expect" = pass ]; then [ $code -eq 0 ]; else [ $code -eq 1 ] && grep -qF "::error::$expect" out.txt; fi
