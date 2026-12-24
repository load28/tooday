set -uo pipefail
B='src/modules/auth src/app.test.ts src/app.security.test.ts src/account- src/auth- src/change-password src/multi-instance src/resource-protection src/revoke-user src/session-store src/session-end src/owner-command src/index.test.ts'
C='src/modules/auth/session-cutoff-cache src/modules/auth/end-user src/session-end'
T="cd apps/bff && NO_COLOR=1 bun test --bail $B"
sum(){ grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)|^Ran' | sort | uniq -c; }
case $1 in
mut) (cd apps/bff && NO_COLOR=1 bun test $B 2>&1 | sum); python3 tmp348r/mut.py $2 "$T" ;;
fix) python3 tmp348r/fix.py; git diff -- apps; bun run typecheck 2>&1 | grep -aE 'error|Tasks:'; (cd apps/bff && NO_COLOR=1 bun test $B 2>&1 | sum); python3 tmp348r/mut.py 0/1 "$T" 'cutoff 없음을|새 세션을' ;;
rep) cd apps/bff; for i in 1 2 3 4; do NO_COLOR=1 bun test --randomize --rerun-each 25 $C 2>&1 | sum; done
  echo '바쁜 CPU'; for i in $(seq 24); do yes > /dev/null & done; for i in 1 2; do NO_COLOR=1 bun test --randomize --rerun-each 10 $C 2>&1 | sum; done; kill $(jobs -p) ;;
esac
exit 0
