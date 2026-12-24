#!/usr/bin/env bash
set -uo pipefail
old() { cp tmp336/old.test.ts.txt apps/web/src/entities/task/server-cache.test.ts; }
names() { (cd apps/web && bunx --no-install vitest run --reporter=json --outputFile=/tmp/$1.json >/dev/null 2>&1); python3 - "$1" <<'P'
import json,sys
j=json.load(open(f'/tmp/{sys.argv[1]}.json'));t=[a for f in j['testResults'] for a in f['assertionResults']]
open(f'/tmp/{sys.argv[1]}.names','w').write('\n'.join(sorted(a['title'] for a in t))+'\n')
print('##',sys.argv[1],'테스트',len(t),'통과',sum(a['status']=='passed' for a in t),'파일',len(j['testResults']))
P
}
case $1 in
  checks) bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error apps packages docs 2>&1 | tail -40; bun run lint:deps 2>&1 | grep -E "✘|error|no dep"
    python3 tmp336/compare.py tmp336/old.test.ts.txt; names new
    mkdir /tmp/keep; for f in task-sync task-sync-cursor commands aggregates project-load open-collection; do mv apps/web/src/entities/task/$f.test.ts /tmp/keep/; done; old; names old
    diff /tmp/old.names /tmp/new.names && echo "## 이름 같음" ;;
  seeds|alone) python3 tmp336/order.py "$@" ;;
  mut) [ $2 = old ] && old; python3 tmp336/mut.py "${@:2}" ;;
esac
exit 0
