set +e
pids=""; for i in $(seq 16); do (while :; do :; done) & pids="$pids $!"; done
for i in $(seq 8); do bun test ./scripts/lint-deps.test.ts > /tmp/out 2>&1; echo "exit $? $(tail -4 /tmp/out | tr '\n' ' ')"; done
kill $pids
