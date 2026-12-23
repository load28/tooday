#!/usr/bin/env bash
set -uo pipefail
PG=$(docker ps -q --filter ancestor=postgres:16@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a | head -1); [ -n "$PG" ] || PG=$(docker ps --format '{{.ID}} {{.Image}}' | grep postgres | cut -d' ' -f1)
NET=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.NetworkID}}{{end}}' $PG | cut -c1-12); BR=br-$NET; ip -br link | grep $BR
cp tmp97/client.ts.txt apps/bff/src/tmp97-client.ts; cp tmp97/server.ts.txt apps/bff/src/tmp97-server.ts
C="bun src/tmp97-client.ts"
round() { # 이름 cpu delay 시나리오...
  local name=$1 rows=$2; shift 2
  (cd apps/bff; bun src/tmp97-server.ts > /tmp/s.log 2>&1 & echo $! > /tmp/pid
  for i in $(seq 60); do grep -q ready /tmp/s.log && break; sleep 0.5; done
  $C setup $rows || { cat /tmp/s.log; exit 1; }
  [ "${CPUS:-}" ] && docker update --cpus $CPUS $PG >/dev/null
  [ "${DELAY:-}" ] && sudo tc qdisc add dev $BR root netem delay $DELAY
  u=0
  for sc in "$@"; do
    echo "== $name rows=$rows cpus=${CPUS:-all} delay=${DELAY:-0} $sc"
    if [ "$sc" = screen ]; then $C screen $u; else
      rm -f /tmp/stop; $C other & O=$!; sleep 1; timeout 90 $C crowd $u $sc; touch /tmp/stop; wait $O; fi
    curl -s localhost:3999/seen; echo; u=$((u+1))
  done
  docker update --cpus 4 $PG > /dev/null; [ "${DELAY:-}" ] && sudo tc qdisc del dev $BR root
  kill $(cat /tmp/pid)); sleep 1
}
all() {
  DELAY=2ms round "$1" 1100 screen; DELAY=2ms round "$1" 10000 screen; DELAY=2ms round "$1" 50 screen
  round "$1" 10000 "range 600"
  CPUS=0.5 round "$1" 10000 "range 600" "insights 600"
}
all main
git apply tmp97/T289.diff || exit 1
all turns-10s
sed -i 's/maxWaitMs: deps.config.pgTimeouts.statementTimeoutMs,/maxWaitMs: 15_000,/' apps/bff/src/app.ts
round turns-15s 10000 "range 600"; CPUS=0.5 round turns-15s 10000 "range 600" "insights 600"
exit 0
