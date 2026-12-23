. tmp290/lib.sh
rm -rf /tmp/keep && mkdir /tmp/keep && mv tmp290 /tmp/keep/
declare -A pid
go() { local n=$1; shift; ("$@" > "/tmp/c-$n.log" 2>&1) & pid[$n]=$!; }
go typecheck bun run typecheck
go biome bun run check .
go deps bun run lint:deps
go web bash -c 'cd apps/web && NO_COLOR=1 bun run test'
bad=0
for n in typecheck biome deps web; do if wait "${pid[$n]}"; then echo "RESULT $n ok"; else echo "RESULT $n 실패"; bad=1; fi; tail -12 "/tmp/c-$n.log"; done
(cd apps/web && bun run build > /tmp/build.log 2>&1) && echo "RESULT build ok" || { echo "RESULT build 실패"; tail -30 /tmp/build.log; bad=1; }
exit $bad
