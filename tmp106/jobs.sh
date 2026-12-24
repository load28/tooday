case $1 in
chk) shift; ap "$@"; checks ;;
bff) shift; ap "$1"; shift; bffall "$@" ;;
web) shift; ap "$1"; shift; web "$@" ;;
mut) ap $2; timeout 660 python3 tmp106/mut.py $2 ${3:-0/1} ;;
memfuzz) git show HEAD:apps/bff/src/modules/task/adapters/memory.ts > apps/bff/src/modules/task/adapters/old-memory.ts; ap $2; cp tmp106/memfuzz.test.ts apps/bff/src/tmp106.test.ts; (cd apps/bff && NO_COLOR=1 timeout 200 bun test src/tmp106.test.ts 2>&1 | grep -E "##|error|pass|fail" | cut -c1-600 | head -30) ;;
esac
case ${1:-} in
tabs) ap $2; sed -i 's/^    evaluate,$/    evaluate, send,/; s/timeoutMs = 20_000/timeoutMs = 60_000/' scripts/chrome.ts; buildweb; docker update --restart=no $(docker ps -q) > /dev/null; timeout 560 bun --no-install tmp106/tabs.ts $2 $3 ${4:-5} ;;
esac
case ${1:-} in
nostore) ap $2; grep -q BackForwardCache scripts/chrome.ts && sed -i "/disable-features=BackForwardCache/d" scripts/chrome.ts; sed -i 's/^    evaluate,$/    evaluate, send,/; s/timeoutMs = 20_000/timeoutMs = 60_000/' scripts/chrome.ts; buildweb; if [ $3 = same ]; then H="localhost localhost"; else H="app.tooday.test api.tooday.test"; fi; timeout 400 bun --no-install tmp106/nostore.ts $2 $H $4 ;;
screens) ap $2; sed -i "/BackForwardCache/d" scripts/chrome.ts; NO_COLOR=1 timeout 500 bun test scripts/signed-in-screens.test.ts 2>&1 | grep -E "\((pass|fail)\)|error:|^ *[0-9]+ (pass|fail)" | head -80 ;;
scripts) ap $2; NO_COLOR=1 timeout 300 bun test scripts/ci/production-images.test.ts 2>&1 | grep -E "\(fail\)|error:|^ *[0-9]+ (pass|fail)" ;;
esac
