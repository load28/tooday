#!/usr/bin/env bash
set -uo pipefail
PG=$(docker ps --format '{{.ID}} {{.Image}}' | grep postgres | cut -d' ' -f1)
NET=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.NetworkID}}{{end}}' $PG | cut -c1-12); BR=br-$NET
S=$1
one() { (cd apps/bff && node "$GITHUB_WORKSPACE/tmp305/load.mjs" $1 "$S"); }
both() { one $1; sudo tc qdisc add dev $BR root netem delay 2ms; DELAY=2ms one $1; sudo tc qdisc del dev $BR root; docker update --cpus 0.5 $PG >/dev/null; DELAY=cpu0.5 one $1; docker update --cpus 4 $PG >/dev/null; }
git fetch -q --depth=1 origin 50aeeb30 2>/dev/null || git fetch -q --depth=1 origin main
both PR
cp -r apps/bff/src /tmp/new; rm -rf apps/bff/src; git archive FETCH_HEAD apps/bff/src | tar x
both MAIN
