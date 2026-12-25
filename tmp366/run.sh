set -uo pipefail
export NO_COLOR=1 PATH=$PWD/node_modules/.bin:$PATH
MOD="./src/modules/task ./src/account-deletion-order.test.ts ./src/task-sync.test.ts"
ADP="./src/modules/task/adapters"
main() { rm -rf apps/bff/src; git checkout f561778 -- apps/bff/src; ls apps/bff/src/modules/task/adapters/; }
names() { sed -E 's/ \[[0-9.]+ms\]//; s/[0-9a-f]{8}-[0-9a-f-]{27}/UUID/g' | grep -aE '^\((pass|fail|skip|todo)\)' | sort; }
full() { (cd apps/bff && bun test src > /tmp/o 2>&1; echo "exit $?"; tail -6 /tmp/o; grep -a '^(fail)' /tmp/o); echo "@@B64"; names < /tmp/o | xz -9 | base64 -w 200; echo "@@END"; }
case $1 in
static) biome check apps packages scripts; echo "biome $?"; bun run typecheck 2>&1 | tail -8; echo "types $?"; bun run lint:deps 2>&1 | tail -5 ;;
full) full ;;
fullmain) main; full ;;
mut) python3 tmp366/mut.py all $2 $3 $MOD ;;
sixmain) main; python3 tmp366/mut.py six $2 $3 src ;;
rep) cd apps/bff; for i in $(seq 25); do bun test $ADP/prune.test.ts $ADP/create.test.ts $ADP/sync-reader.test.ts $ADP/tasks.test.ts > /tmp/o 2>&1; echo "$i exit $? $(grep -aE '^ *[0-9]+ (pass|fail)' /tmp/o | tr '\n' ' ')"; grep -a '^(fail)' /tmp/o; done
  bun test --help 2>&1 | grep -iE 'random|seed' ;;
rand) cd apps/bff; for i in $(seq 25); do bun test --seed $i $MOD > /tmp/o 2>&1; echo "seed $i exit $? $(grep -aE '^ *[0-9]+ (pass|fail)' /tmp/o | tr '\n' ' ')"; grep -a '^(fail)' /tmp/o; done ;;
load) cd apps/bff; for c in $(seq $(($(nproc)*3))); do (while :; do :; done) & done; for i in $(seq 15); do bun test $ADP/prune.test.ts $ADP/create.test.ts $ADP/sync-reader.test.ts > /tmp/o 2>&1; echo "load $i exit $? $(grep -aE '^ *[0-9]+ (pass|fail)' /tmp/o | tr '\n' ' ')"; grep -a '^(fail)' /tmp/o; done; kill $(jobs -p) ;;
esac
exit 0
