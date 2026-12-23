. tmp291/lib.sh
python3 - <<'PY'
s=open('docs/operations/deployment.md').read(); s=s[s.index('### 정책이 켜져 있는지 확인하기'):]
s=s[s.index('```bash\n')+8:]; open('/tmp/confirm.sh','w').write(s[:s.index('```')])
PY
scripts/local-cluster.sh up 2>&1 | tail -4
$K get netpol; $K logs job/bff-migrate | tail -1 | cut -c1-200
M="p$RANDOM@example.com"; signup 0 "$M"; ssr 0 "$M"
echo "=== 문서의 확인: 정책이 켜짐"; time bash /tmp/confirm.sh
cat > /tmp/try.js <<'JS'
const net=require('net');(async()=>{for(const t of process.argv.slice(-1)[0].split(',')){const i=t.lastIndexOf(':');const v=await new Promise(r=>{const s=net.connect(Number(t.slice(i+1)),t.slice(0,i));const e=x=>{s.destroy();r(x)};setTimeout(()=>e('막힘'),3000);s.on('connect',()=>e('열림'));s.on('error',x=>e(x.code))});console.log('  '+t+' '+v)}process.exit()})()
JS
T="postgres:5432,redis:6379,1.1.1.1:443,bff:3002,web:80,kubernetes.default:443,169.254.169.254:80"
tries() { echo "web →"; $K exec deploy/web -- node -e "$(cat /tmp/try.js)" "$T"; echo "bff →"; $K exec deploy/bff -- bun -e "$(cat /tmp/try.js)" "$T"; }
echo "=== 길마다"; tries
echo "=== 소유자 명령"
sed 's/image: tooday-bff/image: tooday-bff:local/' deploy/k8s/operations/owner-command-job.yaml > /tmp/oc.yaml
python3 - <<PY
import uuid
s=open('/tmp/oc.yaml').read().replace('"src/owner-command.ts"]','"src/owner-command.ts", "audit-events", "%s"]'%uuid.uuid4()); open('/tmp/oc.yaml','w').write(s)
PY
J=$(kubectl create -f /tmp/oc.yaml -o name); $K wait --for=condition=complete $J --timeout=60s; $K logs $J --tail 3 | cut -c1-200
echo "=== 이름표 없는 Pod"
$K run stray --image=tooday-bff:local --image-pull-policy=Never --restart=Never --command -- sleep 600 > /dev/null; $K wait --for=condition=ready pod/stray --timeout=60s; sleep 2
$K exec stray -- bun -e "$(cat /tmp/try.js)" "$T"
echo "=== BFF의 길도 없앰(네트워크가 막힌 경우)"; $K get netpol bff-egress -o yaml > /tmp/be.yaml; $K delete netpol bff-egress; sleep 3
for i in 1; do $K get pod -l app.kubernetes.io/name=bff; bash /tmp/confirm.sh; done
echo "=== 정책을 모두 지움(꺼진 경우)"; $K delete netpol --all > /dev/null; sleep 3; bash /tmp/confirm.sh; tries
exit 0
