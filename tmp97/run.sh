#!/usr/bin/env bash
set -uo pipefail
cd apps/bff
C="bun src/tmp97-client.ts"
for limit in 0 1 2 3 4; do
for rows in 1100 10000; do
  READ_TURNS=$limit bun src/tmp97-server.ts > /tmp/s.log 2>&1 & S=$!
  for i in $(seq 60); do grep -q ready /tmp/s.log && break; sleep 0.5; done
  $C setup $rows || cat /tmp/s.log
  u=0
  for sc in "insights 100" "insights 600" "range 100" "range 600"; do
    echo "== limit=$limit rows=$rows $sc"
    set -- $sc
    $C other 8000 & O=$!
    sleep 1
    $C crowd $u $1 $2
    wait $O
    curl -s localhost:3999/seen; echo
    u=$((u+1))
  done
  kill $S; wait $S 2>/dev/null
done; done
