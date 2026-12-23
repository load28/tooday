export BUDGET=45 STEPS=25
case $1 in
fuzzmain) FROM=$2; export FROM; probe fuzz ;;
fuzz) shift; FROM=$1; export FROM; shift; ap "$@"; probe fuzz ;;
web) shift; ap "$@"; web ;;
chk) shift; ap "$@"; checks ;;
bffchk) shift; ap "$@"; checks; scripts/ci/bff-test-no-skip.sh 2>&1 | grep -E "^\(fail\)|bff: |error:|^ *[0-9]+ (pass|fail)" | tail -40 ;;
outage) shift; ap "$@"; cp tmp101/outage.test.ts apps/bff/src/tmp101.test.ts; (cd apps/bff && bun test src/tmp101.test.ts 2>&1 | grep -E '^##|error|fail|pass') ;;
schemas) shift; cp -r packages/shared/src packages/shared/old; ap "$@"; bun --no-install tmp101/schemas.ts; rm -r packages/shared/old; checks; (cd packages/shared && bun test src 2>&1 | grep -E '^\(fail|error| pass| fail'); (cd apps/web && bun run build 2>&1 | tail -3; cat .output/public/assets/*.js | wc -c); git stash -q; (cd apps/web && bun run build > /dev/null 2>&1; cat .output/public/assets/*.js | wc -c) ;;
open) shift; ap "$@"; probe open ;;
esac
