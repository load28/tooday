#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
if [ "$2" = main ]; then git checkout -q 3cab890 -- apps/web/src; rm -f apps/web/src/entities/task/known-task.test.ts; fi
case $1 in
fix) python3 - <<'P'
p='apps/web/src/entities/task/change-feed.ts'; s=open(p).read()
a='''    do {
      pullAgain = false;
      const { hasMore } = await readPage();
      if (hasMore) pullAgain = true;
    } while (pullAgain && canPull());
'''
assert a in s
s=s.replace(a,'    try {\n'+a+'    } finally {\n      pulling = undefined;\n    }\n').replace('''      .then(clearFailure)
      .finally(() => {
        pulling = undefined;
      });''','      .then(clearFailure);')
open(p,'w').write(s)
P
  cp tmp412/rv.test.ts apps/web/src/entities/task/; cd apps/web && FUZZ=12000 timeout 1300 vitest run src/entities/task/rv.test.ts src/entities/task/change-feed.test.ts 2>&1 | grep -aE 'RV\||Tests|FAIL|Error:' | cut -c1-900 | head -40 ;;
macro) cp tmp412/rv.test.ts apps/web/src/entities/task/; cd apps/web && MACRO=1 FROM=20001 FUZZ=30000 timeout 1300 vitest run src/entities/task/rv.test.ts 2>&1 | grep -aE 'RV\||Tests|FAIL|Error:' | cut -c1-900 | head -40 ;;
net) cp tmp412/rv.test.ts apps/web/src/entities/task/; cd apps/web && MACRO=net FROM=$3 FUZZ=2500 timeout 1300 vitest run src/entities/task/rv.test.ts 2>&1 | grep -aE 'RV\||Tests|FAIL|Error:' | cut -c1-900 | head -40 ;;
rv) cp tmp412/rv.test.ts apps/web/src/entities/task/; cd apps/web && FUZZ=12000 timeout 1300 vitest run src/entities/task/rv.test.ts 2>&1 | grep -aE 'RV\||Tests|FAIL|Error:|✗|×' | cut -c1-900 | head -80 ;;
mut) timeout 1500 python3 tmp412/mut.py ;;
chrome) sed -i 's|    setTimeZone:|    emulate: async (ms: number) => { await send("Network.enable"); await send("Network.emulateNetworkConditions", { offline: false, latency: ms, downloadThroughput: -1, uploadThroughput: -1 }); },\n    setTimeZone:|' scripts/chrome.ts
  (cd apps/web && NODE_ENV=production bun run build >/tmp/b 2>&1 || tail -30 /tmp/b)
  VARIANT=$2 timeout 1100 bun ./tmp412/slow.ts 2>&1 | grep -aE '^M\||rror' | head -80 ;;
esac
exit 0
