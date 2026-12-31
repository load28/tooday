#!/usr/bin/env bash
set -o pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH REPO=$PWD
ulimit -n 200000 || ulimit -n $(ulimit -Hn)
tf_install() { V=1.14.9; bun scripts/ci/fetch-pinned-file.ts "https://releases.hashicorp.com/terraform/$V/terraform_${V}_linux_amd64.zip" 2e5cffc20a0b48a67a76268723bd5a10b8666f69b2aa4f04906e206726bedd63 "$RUNNER_TEMP/terraform.zip" >/dev/null; (cd "$RUNNER_TEMP"; unzip -oq terraform.zip terraform; sudo install -m 0755 terraform /usr/local/bin/terraform); (cd deploy/terraform; terraform init -backend=false -lockfile=readonly -input=false 2>&1 | tail -2); }
kind=$1; shift
case $kind in
sse) psql "$PG_TEST_URL" -Atc 'show max_connections' ; cp tmp123/sse.ts apps/bff/src/tmp-sse.ts; cd apps/bff; env "$@" bun --no-env-file src/tmp-sse.ts 2>&1 | tail -60;;
check) git apply tmp123/$1.diff; (biome check apps packages scripts 2>&1 | tail -40) ; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -2
  if [ $2 = web ]; then (cd apps/web; vitest run 2>&1 | grep -E 'Tests|FAIL|rror:' | head -30); else (cd apps/bff; bun test 2>&1 | grep -E '^ *[0-9]+ (pass|fail|skip)|\(fail\)|error:' | head -40); fi;;
chrome) [ $1 = main ] || git apply tmp123/$1.diff; (cd apps/web; NODE_ENV=production bun run build >/dev/null 2>&1); VARIANT=$1 bun test ./tmp123/$2.test.ts 2>&1 | grep -E 'M\||rror|pass|fail' | head -60;;
mut) [ -s tmp123/$1.diff ] && git apply tmp123/$1.diff; [ $1 = T397 ] && tf_install; python3 tmp123/mut.py $1 $2 | sed 's/^/M|/';;
capt) git apply tmp123/T399.diff; (cd apps/web; NODE_ENV=production bun run build >/dev/null 2>&1); BFF_ENV='{"BFF_SSE_MAX_CONNECTIONS":"1"}' VARIANT=T399 bun test ./tmp123/cap.test.ts 2>&1 | grep -E 'M\||rror|pass|fail' | head -40;;
sseT) git apply tmp123/T399.diff; cp tmp123/sse.ts apps/bff/src/tmp-sse.ts; cd apps/bff; env "$@" bun --no-env-file src/tmp-sse.ts 2>&1 | tail -60;;
tf) git apply tmp123/T397.diff; tf_install; (cd deploy/terraform; terraform fmt -check -recursive -diff; terraform validate; terraform test 2>&1 | grep -vE '^│ *$|targeting|target option|current config|result of this|exceptional|suggests|message\.$|mistakes|^[╷╵]' > /tmp/t; grep -n 'fail' /tmp/t; grep -A45 'fail$' /tmp/t | cut -c1-300 | head -70); (cd apps/bff; bun test src/index.test.ts -t "Terraform" 2>&1 | grep -aE "M|pass|fail|error" | tail -20); biome check apps/bff 2>&1 | tail -4;  bun run typecheck 2>&1 | grep -E 'error|Tasks:';;
fuzz) cp apps/web/src/features/tasks/task-detail-screen.tsx apps/web/src/features/tasks/main.tsx; git apply tmp123/$1.diff; cp tmp123/fuzz.test.tsx apps/web/src/features/tasks/; cd apps/web; env SEED=$2 N=$3 $4 vitest run src/features/tasks/fuzz.test.tsx 2>&1 | grep -E 'M\||rror|Tests' | head -40;;
esac
exit 0
