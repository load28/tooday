#!/usr/bin/env bash
set -uo pipefail
case $1 in
fuzz) cp tmpr333/fuzz.test.ts apps/bff/src/tmpr333.test.ts; (cd apps/bff && NO_COLOR=1 timeout 300 bun test src/tmpr333.test.ts 2>&1 | grep -vE '"level"' | tail -60) ;;
sug) cp tmpr333/suggest.test.ts apps/bff/src/modules/task/tmpr333.test.ts; timeout 1000 python3 tmpr333/mut.py 0/1 suggest ;;
mut) timeout 1000 python3 tmpr333/mut.py $2 ;;
chrome) if [ $2 = main ]; then git checkout -q "$BASE_SHA" -- apps/web/src apps/bff/src || exit 1; fi
  sed -i 's/timeoutMs = 20_000/timeoutMs = 60_000/' scripts/chrome.ts
  python3 - <<'Q'
p='apps/bff/src/modules/task/router.ts'; s=open(p).read(); a="      await tasks.remove({ userId: ctx.userId, id: input.id });\n"; assert s.count(a)==1
open(p,'w').write(s.replace(a,a+"      if (await Bun.file('/tmp/die').exists()) {\n        await Bun.file('/tmp/die').delete();\n        process.kill(process.pid, 'SIGKILL');\n        await Bun.sleep(5000);\n      }\n"))
Q
  (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -2); timeout 600 bun --no-install tmpr333/chrome.ts "$2" "$3" "${4:-}" ;;
esac
exit 0
