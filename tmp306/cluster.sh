. tmp306/lib.sh
python3 - <<'PY'
s=open('docs/operations/deployment.md').read(); s=s[s.index('### 정책이 켜져 있는지 확인하기'):]
s=s[s.index('```bash\n')+8:]; open('/tmp/confirm.sh','w').write(s[:s.index('```')])
PY
cp -r tmp306 /tmp/; git fetch -q origin main; HEADSHA=$(git rev-parse HEAD)
git checkout -q origin/main; scripts/local-cluster.sh up 2>&1 | tail -2
M="p$RANDOM@example.com"; signup 0 "$M"; ssr 0 "$M"
echo "=== 1. Argo CD처럼 Service와 규칙만 먼저 바뀐 틈(옛 웹, 옛 BFF)"
git checkout -q $HEADSHA; kubectl kustomize deploy/k8s/overlays/local > /tmp/new.yaml
python3 - <<'PY'
d=open('/tmp/new.yaml').read().split('\n---\n')
open('/tmp/wave0.yaml','w').write('\n---\n'.join(x for x in d if '\nkind: Service\n' in '\n'+x or '\nkind: NetworkPolicy\n' in '\n'+x))
PY
kubectl apply -f /tmp/wave0.yaml | tail -8
for i in 1 2 3; do ssr 0 "$M"; done
for w in 10 20 40; do sleep $w; echo "쉰 시간 ${w}초"; ssr 0 "$M"; ssr 0 "$M"; ssr 0 "$M"; done
echo "=== 2. 끝까지 배포"; scripts/local-cluster.sh deploy > /tmp/d.log 2>&1; echo "deploy $?"; sleep 45; $K get pod; ssr 0 "$M"
echo "=== 3. 문서의 확인 명령"; bash /tmp/confirm.sh
cat > /tmp/try.js <<'JS'
const net=require('net');(async()=>{const out=[];for(const t of process.argv.slice(-1)[0].split(',')){const i=t.lastIndexOf(':');const v=await new Promise(r=>{const s=net.connect(Number(t.slice(i+1)),t.slice(0,i));const e=x=>{s.destroy();r(x)};setTimeout(()=>e('막힘'),2500);s.on('connect',()=>e('열림'));s.on('error',x=>e(x.code))});out.push(t+' '+v)}console.log('  '+out.join(' | '));process.exit()})()
JS
T="postgres:5432,redis:6379,1.1.1.1:443,bff:3002"
$K run stray --image=tooday-bff:local --image-pull-policy=Never --restart=Never --command -- sleep 1800 > /dev/null; $K wait --for=condition=ready pod/stray --timeout=60s > /dev/null
cat > /tmp/job.yaml <<'Y'
apiVersion: batch/v1
kind: Job
metadata: {name: probe, namespace: tooday}
spec:
  template:
    metadata: {labels: {app.kubernetes.io/name: bff-owner-command}}
    spec: {restartPolicy: Never, containers: [{name: a, image: "tooday-bff:local", imagePullPolicy: Never, command: ["sleep","1800"]}]}
Y
kubectl apply -f /tmp/job.yaml > /dev/null; sleep 8
tries() { echo " 웹"; $K exec deploy/web -- node -e "$(cat /tmp/try.js)" "$T"; echo " BFF"; $K exec deploy/bff -- bun -e "$(cat /tmp/try.js)" "$T"; echo " Job"; $K exec job/probe -- bun -e "$(cat /tmp/try.js)" "$T"; echo " 이름표 없음"; $K exec stray -- bun -e "$(cat /tmp/try.js)" "$T"; }
echo "=== 4. 규칙 그대로"; tries
$K get pod --show-labels | cut -c1-260
for n in default-deny-egress dns-egress web-egress bff-egress bff-job-egress; do
  $K get netpol $n -o yaml > /tmp/one.yaml; $K delete netpol $n > /dev/null; sleep 3; echo "=== 5. $n 하나를 지움"; tries; kubectl apply -f /tmp/new.yaml > /dev/null 2>&1; sleep 3; done
np() { printf 'apiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata: {name: extra, namespace: tooday}\nspec:\n  podSelector: %s\n  policyTypes: ["Egress"]\n  egress: [{}]\n' "$1" | kubectl apply -f - > /dev/null; sleep 3; }
echo "=== 6. 검사가 통과시키는 규칙: pod-template-hash Exists"; np '{matchExpressions: [{key: pod-template-hash, operator: Exists}]}'; tries
echo "=== 7. 검사가 통과시키는 규칙: job-name=probe"; np '{matchLabels: {job-name: probe}}'; tries; $K delete netpol extra > /dev/null
echo "=== 8. main으로 되돌릴 때 Service만 먼저 80으로"; $K patch svc bff --type=json -p='[{"op":"replace","path":"/spec/ports/0/port","value":80}]'; sleep 40; for i in 1 2 3; do ssr 0 "$M"; done
exit 0
