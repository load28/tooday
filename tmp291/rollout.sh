. tmp291/lib.sh
cp -r tmp291 /tmp/; HEADSHA=$(git rev-parse HEAD)
git checkout -q origin/main
scripts/local-cluster.sh up 2>&1 | tail -2
for u in 0 1; do E[$u]="p$u$RANDOM@example.com"; signup $u "${E[$u]}"; done
loop() { local n=0 u; while [ ! -f /tmp/stop ]; do n=$((n+1)); u=$((n%2)); curl -s -L -m 40 -b /tmp/jar$u -o /tmp/body-$1 -w "%{http_code} %{time_total}" "$2" > /tmp/w-$1; echo "$(cat /tmp/w-$1) $(grep -c "${E[$u]}" /tmp/body-$1)" >> /tmp/log-$1; sleep 0.4; done; }
rollout() { rm -f /tmp/stop /tmp/log-*; loop ssr localhost:3000/today & loop bff localhost:3002/ready & sleep 3; scripts/local-cluster.sh deploy > /tmp/d.log 2>&1; echo "deploy $?"; sleep 8; touch /tmp/stop; wait
  for l in ssr bff; do echo "$l (코드 이메일)"; cut -d' ' -f1,3 /tmp/log-$l | sort | uniq -c; echo "가장 느림 $(sort -k2 -n /tmp/log-$l | tail -1)"; done; }
git checkout -q $HEADSHA; echo "=== main에서 T291로"; rollout; $K get netpol,svc
echo "=== T291에서 main으로"; git checkout -q origin/main; rollout; $K get netpol,svc
exit 0
