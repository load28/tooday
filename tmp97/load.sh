#!/usr/bin/env bash
set -uo pipefail
PG=$(docker ps --format '{{.ID}} {{.Image}}' | grep postgres | cut -d' ' -f1)
NET=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.NetworkID}}{{end}}' $PG | cut -c1-12); BR=br-$NET
round() {
  local name=$1 rows=$2; shift 2
  cp tmp97/client.ts.txt apps/bff/src/tmp97-client.ts; cp tmp97/server.ts.txt apps/bff/src/tmp97-server.ts
  local C="bun src/tmp97-client.ts"
  pushd apps/bff > /dev/null
  bun src/tmp97-server.ts > /tmp/s.log 2>&1 & local S=$!
  for i in $(seq 60); do grep -q ready /tmp/s.log && break; sleep 0.5; done
  $C setup $rows || cat /tmp/s.log
  [ "${CPUS:-}" ] && docker update --cpus $CPUS $PG >/dev/null
  [ "${DELAY:-}" ] && sudo tc qdisc add dev $BR root netem delay $DELAY
  local u=0
  for sc in "$@"; do
    echo "== $name rows=$rows cpus=${CPUS:-all} delay=${DELAY:-0} sql_sessions=${SQL_SESSIONS:-no} read_seconds=${READ_SECONDS:-0} | $sc"
    curl -s localhost:3999/seen > /dev/null
    case "$sc" in
      screen) $C screen $u ;;
      probe) $C probe ;;
      abort*) $C abort $u ${sc#abort } ;;
      *) rm -f /tmp/stop; $C other & local O=$!; sleep 1; timeout 90 $C crowd $u $sc; touch /tmp/stop; wait $O ;;
    esac
    curl -s localhost:3999/seen | cut -c1-600; echo; sleep 2; u=$((u+1))
  done
  docker update --cpus 4 $PG > /dev/null; [ "${DELAY:-}" ] && sudo tc qdisc del dev $BR root
  kill $S; wait $S 2>/dev/null
  popd > /dev/null; rm -f apps/bff/src/tmp97-*.ts
}
export BUN_CONFIG_MAX_HTTP_REQUESTS=2000
reads() {
  round $1 10000 "range 600" "insights 600"
  DELAY=2ms round $1 10000 "range 600" "insights 600"
  CPUS=0.5 round $1 10000 "range 600" "insights 600"
  round $1 10000 "abort insights 20" "abort insights 100" "abort range 500"
  DELAY=2ms SQL_SESSIONS=1 round $1 10000 "range 600"
  READ_SECONDS=3 round $1 50 "range 12" "range 20" "range 30"
}
writes() {
  DELAY=2ms round $1 1100 "update 590" "update-in-project 590" "create 590" "create-in-project 590"
  CPUS=0.5 round $1 1100 "update 590" "update-in-project 590" "create 590" "create-in-project 590"
}
all() { $KIND $1; }
KIND=$1
HEAD_SRC=$(git rev-parse HEAD)
git fetch -q --depth=1 origin main
rm -rf /tmp/new && cp -r apps/bff/src /tmp/new
git archive FETCH_HEAD apps/bff/src | (rm -rf apps/bff/src; tar x)
all main
rm -rf apps/bff/src && cp -r /tmp/new apps/bff/src
all turns
git status --short
