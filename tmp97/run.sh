#!/usr/bin/env bash
set -uo pipefail
cd apps/bff
C="bun src/tmp97-client.ts"
for cfg in "0 1100" "0 10000" "1 10000" "2 10000" "3 10000" "3 1100"; do
  set -- $cfg; limit=$1; rows=$2
  READ_TURNS=$limit bun src/tmp97-server.ts > /tmp/s.log 2>&1 & S=$!
  for i in $(seq 60); do grep -q ready /tmp/s.log && break; sleep 0.5; done
  $C setup $rows || { cat /tmp/s.log; exit 1; }
  u=0
  for sc in "insights 100" "insights 600" "range 100" "range 600"; do
    echo "== limit=$limit rows=$rows $sc"
    set -- $sc
    rm -f /tmp/stop; $C other & O=$!
    sleep 1
    timeout 60 $C crowd $u $1 $2
    touch /tmp/stop; wait $O
    curl -s localhost:3999/seen; echo
    u=$((u+1))
  done
  kill $S; wait $S 2>/dev/null
done
exit 0
