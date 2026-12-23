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
mut306) ap T305 T306; python3 tmp101/mut306.py $2 ;;
mutk) ap $3; python3 tmp101/mut${3#T}.py $2 ;;
fmt) shift; ap "$@"; LEFTHOOK=0 git -c user.name=t -c user.email=t@t commit -qm x; bunx --no-install biome check --write apps packages scripts 2>&1 | tail -2; echo FMT-BEGIN; git diff | base64 -w 200; echo FMT-END ;;
open) shift; ap "$@"; probe open ;;
limit) shift; ap "$@"; probe limit ;;
esac
