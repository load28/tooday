case $1 in
chk) shift; ap "$@"; checks ;;
bff) shift; ap "$1"; shift; bffall "$@" ;;
web) shift; ap "$1"; shift; web "$@" ;;
mut) ap $2; timeout 660 python3 tmp106/mut.py $2 ${3:-0/1} ;;
memfuzz) git show HEAD:apps/bff/src/modules/task/adapters/memory.ts > apps/bff/src/modules/task/adapters/old-memory.ts; ap $2; cp tmp106/memfuzz.test.ts apps/bff/src/tmp106.test.ts; (cd apps/bff && NO_COLOR=1 timeout 200 bun test src/tmp106.test.ts 2>&1 | grep -E "##|error|pass|fail" | cut -c1-600 | head -30) ;;
esac
case $1 in
tabs) ap $2; sed -i 's/^    evaluate,$/    evaluate, send,/; s/timeoutMs = 20_000/timeoutMs = 60_000/' scripts/chrome.ts; buildweb; docker update --restart=no $(docker ps -q) > /dev/null; timeout 560 bun --no-install tmp106/tabs.ts $2 $3 ${4:-5} ;;
esac
