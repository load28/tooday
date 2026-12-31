#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
prep() { export VARIANTS=$1; mkdir -p /tmp/out; for v in ${1//,/ }; do git reset -q --hard; python3 tmp406/v.py $v || exit 1; (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); rm -rf /tmp/out/$v; cp -a apps/web/.output /tmp/out/$v; echo "SAME css $v $(cat /tmp/out/$v/public/assets/*.css | grep -oE '[^{}]*\{[^{}]*(content-visibility|contain-intrinsic)[^}]*\}' | tr '\n' ' ')"; done; git reset -q --hard; }
case $1 in
smooth) prep $2; export SIZES=$3; timeout 700 bun tmp406/smooth.ts 2>&1 | grep -vE '^\{' | cut -c1-900 | tail -60 ;;
cast) prep $2; export SIZES=$3; timeout 900 bun tmp406/cast.ts 2>&1 | grep -vE '^\{' | cut -c1-300 | tail -60 ;;
tap) prep $2; export SIZES=$3; timeout 700 bun tmp406/tap.ts 2>&1 | grep -vE '^\{' | cut -c1-300 | tail -60 ;;
gest) prep $2; export SIZES=$3; timeout 700 bun tmp406/gest.ts 2>&1 | grep -vE "^\{" | cut -c1-300 | tail -60 ;;
blank) prep $2; export SIZES=$3; timeout 300 bun tmp406/blank.ts 2>&1 | grep -vE "^\{" | cut -c1-300 | tail -60 ;;
scroll) prep $2; export SIZES=$3; timeout 800 bun tmp406/scroll.ts 2>&1 | grep -vE '^\{' | cut -c1-300 | tail -60 ;;
pix) prep $2; timeout 600 bun tmp406/pix.ts 2>&1 | grep -vE '^\{' | cut -c1-300 | tail -40 ;;
speed) prep $2; export SIZES=$3 ROUNDS=$4; timeout 800 bun tmp406/speed.ts 2>&1 | grep -vE '^\{' | cut -c1-400 | tail -60 ;;
same) prep $2; timeout 700 bun tmp406/same.ts 2>&1 | grep -vE '^\{' | cut -c1-900 | tail -120; which pdftoppm pdftotext; cmp /tmp/main.pdf /tmp/T384.pdf; ls -l /tmp/*.pdf ;;
mut) timeout 1050 python3 tmp406/mut.py T384 $2 ;;
again) for i in $(seq $2); do bun -e 'const r=new Bun.RedisClient(process.env.REDIS_TEST_URL);await r.send("FLUSHALL",[]);r.close()'; bun test ./scripts/signed-in-screens.test.ts -t T384 2>&1 | grep -E '^\((pass|fail)|rror|xpected|eceived' | cut -c1-60,190-260; done ;;
esac
exit 0
