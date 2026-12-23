export BUDGET=45 STEPS=25
case $1 in
fuzzmain) FROM=$2; export FROM; probe fuzz ;;
fuzz) shift; FROM=$1; export FROM; shift; ap "$@"; probe fuzz ;;
fuzzt) export TURNS=1 N=3000 BUDGET=100 FROM=$2; shift 2; ap "$@"; probe fuzz ;;
fuzzi) export INIT=1 FROM=$2; shift 2; ap "$@"; probe fuzz ;;
web) shift; ap "$@"; web ;;
chk) shift; ap "$@"; checks ;;
bffchk) shift; ap "$@"; checks; scripts/ci/bff-test-no-skip.sh 2>&1 | grep -E "^\(fail\)|bff: |error:|^ *[0-9]+ (pass|fail)" | grep -v '^##' | tail -40 ;;
outage) shift; ap "$@"; cp tmp101/outage.test.ts apps/bff/src/tmp101.test.ts; (cd apps/bff && bun test src/tmp101.test.ts 2>&1 | grep -E '^##|error|fail|pass') ;;
schemas) shift; cp -r packages/shared/src packages/shared/old; ap "$@"; bun --no-install tmp101/schemas.ts; rm -r packages/shared/old; checks; (cd packages/shared && bun test src 2>&1 | grep -E '^\(fail|error| pass| fail'); (cd apps/web && bun run build 2>&1 | tail -3; cat .output/public/assets/*.js | wc -c); git stash -q; (cd apps/web && bun run build > /dev/null 2>&1; cat .output/public/assets/*.js | wc -c) ;;
mut) shift; m=$1; shift; ap "$@"; python3 tmp101/mut$m.py ;;
testsmain) ap $2; git checkout HEAD -- $(git diff --cached --name-only | grep -vE 'test|tmp101'); git checkout-index -f -a 2>/dev/null; web src/entities/task ;;
mut306) ap T305d T306d; python3 tmp101/mut306.py $2 ;;
mutk) ap $3; python3 tmp101/mut${3#T}.py $2 ;;
fmt) shift; ap "$@"; LEFTHOOK=0 git -c user.name=t -c user.email=t@t commit -qm x; bunx --no-install biome check --write apps packages scripts 2>&1 | tail -2; echo FMT-BEGIN; git diff | base64 -w 200; echo FMT-END ;;
pathv) shift; export PATHS="plain:open,known3,serveS,answerS,del2,prune,pull,serveR2,answerR2,serveR2,answerR2,serveR2,answerR2,serveR2,answerR2" OUT=/tmp/out.txt; ap "$@"; probe walk ;;
walkb) export BIAS=1 RAND=$2 OUT=/tmp/out.txt BUDGET=100; shift 2; ap "$@"; probe walk ;;
walk) export RAND=$2 OUT=/tmp/out.txt BUDGET=100; [ $3 = main ] || { shift 2; ap "$@"; }; probe walk ;;
late) export LATE=1 RAND=$2 OUT=/tmp/out.txt BUDGET=100; shift 2; ap "$@"; probe walk ;;
exh) export PART=$2/1 DEPTH=5 OUT=/tmp/out.txt BUDGET=60; shift 2; ap "$@"; probe walk ;;
tracet) export TURNS=1 TRACE=$2; shift 2; ap "$@"; probe fuzz ;;
trace) export TRACE=$2; shift 2; ap "$@"; probe fuzz ;;
path) export PATHS="$(cat tmp101/paths.txt)" OUT=/tmp/out.txt; shift; [ $1 = main ] || ap "$@"; probe walk ;;
blip) l=$2; shift 2; ap "$@"; (cd apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_LOGIN_IP=100000 BFF_RATE_LIMIT_TRPC_ANON=100000 BFF_RATE_LIMIT_REFRESH_IP=100000 bun src/index.ts > /tmp/b.log 2>&1) & for i in $(seq 60); do curl -sf localhost:3002/ready > /dev/null && break; sleep 0.5; done; docker update --restart=no $(docker ps -q) > /dev/null; timeout 300 bun --no-install tmp101/blip.ts $l; tail -c 600 /tmp/b.log ;;
open) shift; ap "$@"; probe open ;;
limit) shift; ap "$@"; probe limit ;;
esac
