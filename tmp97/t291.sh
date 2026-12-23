#!/usr/bin/env bash
set -uo pipefail
K="kubectl --context kind-tooday -n tooday"
probe() {
  echo "--- $1"
  for t in postgres:5432 redis:6379 bff:$2 1.1.1.1:443; do
    printf 'web -> %s: ' $t; $K exec deploy/web -- node -e "const s=require('net').connect({host:'${t%:*}',port:${t#*:}});s.setTimeout(3000);s.on('connect',()=>{console.log('열림');process.exit()});s.on('timeout',()=>{console.log('막힘(3초)');process.exit()});s.on('error',e=>{console.log(e.code);process.exit()})" 2>&1 | tail -1
  done
  for t in postgres:5432 redis:6379 web:80 1.1.1.1:443; do
    printf 'bff -> %s: ' $t; $K exec deploy/bff -- bun -e "const s=require('net').connect({host:'${t%:*}',port:${t#*:}});s.setTimeout(3000);s.on('connect',()=>{console.log('열림');process.exit()});s.on('timeout',()=>{console.log('막힘(3초)');process.exit()});s.on('error',e=>{console.log(e.code);process.exit()})" 2>&1 | tail -1
  done
  curl -s -o /dev/null -w 'BFF /ready %{http_code}\n' localhost:3002/ready
  curl -s -L -o /tmp/login.html -w '웹 / %{http_code} %{url_effective} %{time_total}s\n' localhost:3000/
  rm -f /tmp/jar; E="p$RANDOM@example.com"
  curl -s -c /tmp/jar -o /dev/null -w '가입 %{http_code}\n' -H 'content-type: application/json' -H 'origin: http://localhost:3000' -d "{\"email\":\"$E\",\"password\":\"long-walk-3-hills\",\"name\":\"probe\"}" localhost:3002/trpc/auth.signup
  curl -s -L -b /tmp/jar -o /tmp/today.html -w '로그인한 웹 SSR /today %{http_code} %{url_effective} %{time_total}s\n' localhost:3000/today; grep -c "$E" /tmp/today.html
  $K get job bff-migrate -o jsonpath='{.status.succeeded}{" 마이그레이션 성공\n"}'
  $K get pods --no-headers | awk '{print $1,$2,$3,$4}'
}
scripts/local-cluster.sh up 2>&1 | tail -4; probe 'main' 80
git apply tmp97/T291.diff || exit 1
scripts/local-cluster.sh deploy 2>&1 | tail -4; probe 'T291' 3002
echo "--- 소유자 명령 Job"; sed 's/image: tooday-bff/image: tooday-bff:local/' deploy/k8s/operations/owner-command-job.yaml | kubectl --context kind-tooday create -f -; sleep 15; $K logs -l app.kubernetes.io/name=bff-owner-command --tail 5
echo "--- 이름표가 없는 Pod"; $K run stray --image=tooday-bff:local --restart=Never --command -- bun -e "const s=require('net').connect(5432,'postgres');s.setTimeout(3000);s.on('connect',()=>{console.log('열림');process.exit()});s.on('timeout',()=>{console.log('막힘');process.exit()});s.on('error',e=>{console.log(e.code);process.exit()})"; sleep 10; $K logs stray
echo "--- 데이터 저장소 규칙을 빠뜨리면"; $K delete netpol bff-egress; $K rollout restart deploy/bff; $K rollout status deploy/bff --timeout=60s; $K get pods -l app.kubernetes.io/name=bff --no-headers | awk '{print $1,$2,$3}'; curl -s -m 10 -o /dev/null -w 'BFF /ready %{http_code}\n' localhost:3002/ready
exit 0
