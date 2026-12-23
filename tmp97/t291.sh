#!/usr/bin/env bash
set -uo pipefail
K="kubectl --context kind-tooday -n tooday"
(git apply tmp97/T291.diff && bunx biome check --write scripts > /tmp/b.log 2>&1; echo "=== biome $?"; tail -20 /tmp/b.log; git add -A scripts deploy .github/workflows/test.yml; echo DIFFSTART; git diff --cached HEAD -- scripts deploy .github/workflows/test.yml | gzip -9 | base64 -w0; echo; echo DIFFEND
bun run typecheck > /tmp/tc.log 2>&1; echo "=== typecheck $?"; grep error /tmp/tc.log | head
rm -f .github/workflows/tmp97.yml.bak; mv .github/workflows/tmp97.yml /tmp/; bun test ./scripts/ci/pr-check-steps.test.ts ./scripts/ci/check-egress-policies.test.ts ./scripts/ci/check-workload-secrets.test.ts ./scripts/ci/rendered-manifest.test.ts ./scripts/ci/production-images.test.ts ./scripts/ci/check-workload-config-references.test.ts 2>&1 | grep -E '^\(fail\)| pass$| fail$'; mv /tmp/tmp97.yml .github/workflows/
check() { kubectl kustomize deploy/k8s/overlays/production > /tmp/p.yaml && bun scripts/ci/check-egress-policies.ts /tmp/p.yaml deploy/k8s/operations; echo "exit $?"; }
echo "--- 렌더한 production"; check
for f in check-workload-secrets check-argocd-sync-order check-alb-request-validation check-bff-shutdown-budget check-argocd-resource-annotations check-app-connection-limit; do a=""; [ $f = check-workload-secrets ] && a=deploy/k8s/operations; bun scripts/ci/$f.ts /tmp/p.yaml $a > /dev/null; echo "$f $?"; done
mut() { echo "--- 변이: $1"; shift; "$@"; check; git checkout -q -- deploy; }
git commit -q -m x --author 'load28 <x@x>' 2>/dev/null || git -c user.name=load28 -c user.email=x@x commit -q -m x
mut 'data-store-egress를 kustomization에서 뺌' sed -i '/data-store-egress/d' deploy/k8s/overlays/production/kustomization.yaml
mut 'Job 규칙에서 bff-migrate를 뺌' sed -i 's/\[bff-migrate, bff-owner-command\]/[bff-owner-command]/' deploy/k8s/overlays/production/data-store-egress.yaml
mut 'DB 규칙을 모든 Pod에' sed -i '0,/podSelector:/{s/podSelector:/podSelector: {}\n  x:/}' deploy/k8s/overlays/production/data-store-egress.yaml
mut 'BFF 서비스 포트를 80으로' sed -i 's/port: 3002$/port: 80/' deploy/k8s/base/bff.yaml
mut '대역을 0.0.0.0\/0으로' sed -i 's/<VPC_CIDR>/0.0.0.0\/0/' deploy/k8s/overlays/production/data-store-egress.yaml
mut '기본 막기와 DNS를 지움' sed -i '/^# 나가는/,$d' deploy/k8s/base/network-policy.yaml
) 2>&1
git checkout -q 2>/dev/null; git reset -q --hard "$GITHUB_SHA"
echo "=== kind main"; scripts/local-cluster.sh up 2>&1 | tail -3
E="p$RANDOM@example.com"
curl -s -c /tmp/jar -o /dev/null -w '가입 %{http_code}\n' -H 'content-type: application/json' -H 'origin: http://localhost:3000' -d "{\"email\":\"$E\",\"password\":\"long-walk-3-hills\",\"name\":\"probe\"}" localhost:3002/trpc/auth.signup
loop() { while [ ! -f /tmp/stop ]; do curl -s -L -m 40 -b /tmp/jar -o /tmp/body-$1 -w "%{http_code} %{time_total}" "$2" > /tmp/w-$1; echo "$(date +%s.%N | cut -c1-14) $(cat /tmp/w-$1) $(grep -c "$E" /tmp/body-$1)" >> /tmp/log-$1; sleep 0.1; done; }
sumup() { cut -d' ' -f2,4 /tmp/log-$1 | sort | uniq -c; awk -v b="$2" '$2!=b' /tmp/log-$1 | sed -n '1p;$p'; sort -k3 -n /tmp/log-$1 | tail -1; }
rollout() { rm -f /tmp/stop /tmp/log-*; loop ssr localhost:3000/today & loop bff localhost:3002/ready & sleep 3; scripts/local-cluster.sh deploy > /tmp/d.log 2>&1; echo "deploy $?"; grep -E 'error|Error|warn' /tmp/d.log | head; sleep 8; touch /tmp/stop; wait; echo "SSR /today (코드, 이메일 보임)"; sumup ssr 200; echo "BFF /ready"; sumup bff 200; }
echo "--- main에서 main으로"; rollout
git apply tmp97/T291.diff
echo "--- main에서 T291로"; rollout
echo "--- T291에서 T291로"; rollout
echo "--- T291에서 main으로"; git reset -q --hard "$GITHUB_SHA"; rollout; $K get netpol
git apply tmp97/T291.diff; scripts/local-cluster.sh deploy > /dev/null 2>&1; echo "다시 T291 $?"
echo "--- 소유자 명령: audit-events"
sed 's/image: tooday-bff/image: tooday-bff:local/; s#"src/owner-command.ts"\]#"src/owner-command.ts", "audit-events", "11111111-1111-4111-8111-111111111111"]#' deploy/k8s/operations/owner-command-job.yaml > /tmp/oc.yaml; grep command /tmp/oc.yaml
J=$(kubectl --context kind-tooday create -f /tmp/oc.yaml -o name); $K wait --for=condition=complete $J --timeout=60s; $K logs $J --tail 5
cat > /tmp/probe.js <<'JS'
const net=require('net');const t0=Date.now();let last='';
const once=()=>new Promise(r=>{const s=net.connect({host:process.env.IP,port:5432});const end=v=>{s.destroy();r(v)};s.setTimeout(500);s.on('connect',()=>end('열림'));s.on('timeout',()=>end('막힘'));s.on('error',e=>end(e.code))});
(async()=>{while(Date.now()-t0<20000){const at=Date.now()-t0;const v=await once();if(v!==last){console.log(at+'ms '+v);last=v}await new Promise(r=>setTimeout(r,50))}})();
JS
IP=$($K get pod postgres-0 -o jsonpath='{.status.podIP}'); $K create configmap probe --from-file=/tmp/probe.js > /dev/null
echo "--- 이름표가 없는 Pod가 뜬 뒤 DB(Pod IP)"
for i in 1 2 3; do $K run stray$i --image=tooday-bff:local --image-pull-policy=Never --restart=Never --overrides="{\"spec\":{\"volumes\":[{\"name\":\"p\",\"configMap\":{\"name\":\"probe\"}}],\"containers\":[{\"name\":\"stray$i\",\"image\":\"tooday-bff:local\",\"imagePullPolicy\":\"Never\",\"command\":[\"bun\",\"/p/probe.js\"],\"env\":[{\"name\":\"IP\",\"value\":\"$IP\"}],\"volumeMounts\":[{\"name\":\"p\",\"mountPath\":\"/p\"}]}]}}" > /dev/null; done
sleep 40; for i in 1 2 3; do echo "stray$i"; $K logs stray$i; done
exit 0
