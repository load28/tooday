set -uo pipefail
D=apps/web/src/entities/task
for ref in 050315f ffb0fd1; do
  for m in none insights summaries; do
    git checkout -q "$ref" -- $D/insights.ts $D/summaries.ts
    [ $m = insights ] && sed -i 's/transport.insights({ today, days }, combined)/transport.insights({ today, days }, signal)/' $D/insights.ts
    [ $m = summaries ] && sed -i 's/transport.summaries(combined)/transport.summaries(signal)/' $D/summaries.ts
    n=$(git diff "$ref" --numstat -- $D/insights.ts $D/summaries.ts | wc -l)
    r=$(cd apps/web && timeout 200 bun run test 2>&1 | grep -aE "^ *.*(Tests |FAIL )" | sort -u | cut -c1-240)
    echo "##mut2 $ref $m changed=$n"; echo "$r"
  done
done
git checkout -q HEAD -- $D
