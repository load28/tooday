#!/usr/bin/env bash
set -uo pipefail
K="kubectl --context kind-tooday -n tooday"
git checkout -q 2>/dev/null; git reset -q --hard "$GITHUB_SHA"
echo "=== kind main"; scripts/local-cluster.sh up 2>&1 | tail -3
for u in 0 1; do E[$u]="p$u$RANDOM@example.com"; curl -s -c /tmp/jar$u -o /dev/null -w '가입 %{http_code}\n' -H 'content-type: application/json' -H 'origin: http://localhost:3000' -d "{\"email\":\"${E[$u]}\",\"password\":\"long-walk-3-hills\",\"name\":\"probe\"}" localhost:3002/trpc/auth.signup; done
loop() { local n=0 u; while [ ! -f /tmp/stop ]; do n=$((n+1)); u=$((n%2)); curl -s -L -m 40 -b /tmp/jar$u -o /tmp/body-$1 -w "%{http_code} %{time_total}" "$2" > /tmp/w-$1; echo "$(date +%s.%N | cut -c1-14) $(cat /tmp/w-$1) $(grep -c "${E[$u]}" /tmp/body-$1)" >> /tmp/log-$1; sleep 0.4; done; }
sumup() { cut -d' ' -f2,4 /tmp/log-$1 | sort | uniq -c; awk -v b="$2" '$2!=b' /tmp/log-$1 | sed -n '1p;$p'; sort -k3 -n /tmp/log-$1 | tail -1; }
rollout() { rm -f /tmp/stop /tmp/log-*; loop ssr localhost:3000/today & loop bff localhost:3002/ready & sleep 3; scripts/local-cluster.sh deploy > /tmp/d.log 2>&1; echo "deploy $?"; grep -E 'error|Error|warn' /tmp/d.log | head; sleep 8; touch /tmp/stop; wait; echo "SSR /today (코드, 이메일 보임)"; sumup ssr 200; echo "BFF /ready"; sumup bff 200; }
echo "--- main에서 main으로"; rollout
git apply tmp97/T291.diff
echo "--- main에서 T291로"; rollout
$K logs -l app.kubernetes.io/name=web --tail 400 --prefix=false | grep -o '"message":"[^"]*"' | sort | uniq -c | head
echo "--- T291에서 T291로"; rollout
exit 0
