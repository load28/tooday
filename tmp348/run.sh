set -uo pipefail
B='src/modules/auth src/app.test.ts src/app.security.test.ts src/account- src/auth- src/change-password src/multi-instance src/resource-protection src/revoke-user src/session-store src/session-end src/owner-command src/index.test.ts'
C='src/modules/auth/session-cutoff-cache src/modules/auth/end-user src/session-end'
case $1 in
chk) bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bunx --no-install biome check . 2>&1 | tail -60; bun run lint:deps 2>&1 | tail -5 ;;
all) (cd apps/bff; NO_COLOR=1 bun test src 2>&1 | grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)|^Ran') ;;
mut) python3 tmp348/mut.py tmp348/$2.mut.py $3 "cd apps/bff && NO_COLOR=1 bun test --bail $B" "${4:-}" ;;
new) for f in router end-user-sessions; do python3 tmp348/mut.py tmp348/$2.mut.py 0/1 'cd apps/bff && NO_COLOR=1 bun test src/session-end src/modules/auth/end-user' $f; done ;;
rep) cd apps/bff; for i in 1 2 3; do NO_COLOR=1 bun test --randomize --rerun-each 20 $C 2>&1 | grep -aE '^\(fail\)|seed|^ *[0-9]+ (pass|fail|skip)|^Ran' | sort | uniq -c; done
  echo '바쁜 CPU'; for i in $(seq 16); do yes > /dev/null & done; NO_COLOR=1 bun test --randomize --rerun-each 10 $C 2>&1 | grep -aE '^\(fail\)|seed|^ *[0-9]+ (pass|fail|skip)|^Ran' | sort | uniq -c; kill $(jobs -p) ;;
esac
exit 0
