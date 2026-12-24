set -uo pipefail
case $1 in
ssr2) run() { (cd apps/web; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); node tmp369/echo.mjs > /tmp/echo & e=$!; (cd apps/web; PORT=4998 BFF_PUBLIC_URL=http://localhost:4999 BFF_INTERNAL_URL=http://127.0.0.1:4999 exec node .output/server/index.mjs > /tmp/web 2>&1) & w=$!; sleep 4; for p in / /projects; do curl -s -o /tmp/html -w "## $1 $p %{http_code} %{redirect_url}\n" -H 'cookie: a=1' -H 'x-forwarded-for: 203.0.113.7' http://127.0.0.1:4998$p; done; sleep 1; cat /tmp/echo; kill $e $w; sleep 1; }
  run 그대로; sed -i "s/ || typeof window === 'undefined'//" apps/web/src/app/trpc.ts; git diff --stat; run SSR에서도갱신 ;;
chk) bun run typecheck 2>&1 | grep -E 'error|Tasks:' | sed 's/^/## /'; bunx --no-install biome check apps/web/src/app 2>&1 | sed 's/^/## /' | tail -30 ;;
mut) python3 tmp369/mut.py $2 ;;
rep) cd apps/web; f="src/app/bff-fetch.test.ts src/app/ssr-headers.test.ts src/app/refresh-session.test.ts src/app/trpc.test.ts"
  t() { local bad=0 n=0; for s in $(seq $2 $3); do n=$((n+1)); NO_COLOR=1 "${@:4}" bun run test $f --sequence.shuffle --sequence.seed=$s > /tmp/o 2>&1 || { bad=$((bad+1)); grep -E 'FAIL|Error' /tmp/o | head; }; done; echo "## $1 ${n}번 실패 $bad $(grep -E 'Duration' /tmp/o)"; grep ' Tests ' /tmp/o; }
  t 섞기 2000 2049 env
  t CPU20% 2100 2107 sudo -E env PATH=$PATH systemd-run -q --scope -p CPUQuota=20%
  for i in $(seq $(($(nproc)*6))); do (while :; do :; done) & done
  t 바쁨+nice 2200 2214 nice -n 10
  kill $(jobs -p) ;;
ssr) grep -rn "getRequestHeader" apps/web/node_modules/@tanstack/react-start/node_modules/@tanstack/start-server-core/dist/esm/request-response.js node_modules/.bun/@tanstack+start-server-core*/node_modules/@tanstack/start-server-core/dist/esm/request-response.js 2>/dev/null | head -5
  F=$(ls node_modules/.bun/@tanstack+start-server-core*/node_modules/@tanstack/start-server-core/dist/esm/request-response.js | head -1); grep -A4 "function getRequestHeader(" $F
  (cd apps/web; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b)
  node tmp369/echo.mjs > /tmp/echo & (cd apps/web; PORT=4998 BFF_PUBLIC_URL=http://localhost:4999 BFF_INTERNAL_URL=http://127.0.0.1:4999 node .output/server/index.mjs > /tmp/web 2>&1 &) ; sleep 4
  curl -s -o /dev/null -w '## 전부 %{http_code}\n' -H 'cookie: a=1; b=2' -H 'x-forwarded-for: 198.51.100.9, 203.0.113.7' -H 'x-request-id: req-1' -H 'x-amzn-trace-id: Root=1-6-ab' -H 'authorization: Bearer x' -H 'x-client: native' -H 'accept-language: ko' http://127.0.0.1:4998/projects; sleep 1; cat /tmp/echo; : > /tmp/echo
  curl -s -o /dev/null -w '## 하나 %{http_code}\n' -H 'x-request-id: req-2' http://127.0.0.1:4998/projects; sleep 1; cat /tmp/echo ;;
chrome) S=apps/web/src/app/ssr-headers.ts
  one() { bun test ./scripts/signed-in-screens.test.ts > /tmp/c 2>&1; echo "## $1 종료 $? $(grep -aE '^ *[0-9]+ (pass|fail)' /tmp/c | tr '\n' ' ')"; grep -a '^(fail)' /tmp/c | head -3; }
  one 그대로
  for h in "'x-request-id': 'b-1'" "'x-forwarded-for': '203.0.113.7'" "'x-amzn-trace-id': 'Root=1'"; do H="$h" python3 - <<'P'
import os
p='apps/web/src/app/ssr-headers.ts';s=open(p).read();assert s.count("({}))")==1
open(p,'w').write(s.replace("({}))","({ "+os.environ['H']+" }))"))
P
  one "브라우저가 $h 를 붙임"; git checkout -q -- $S; done ;;
esac
exit 0
