. tmp291/lib.sh
python3 - <<'PY'
import textwrap
s=open('docs/operations/deployment.md').read(); s=s[s.index('### 규칙이 필요한 길을 막았을 때'):]
i=s.index('   ```bash\n')+11; open('/tmp/open.sh','w').write(textwrap.dedent(s[i:s.index('   ```\n',i)]))
PY
cat /tmp/open.sh
scripts/local-cluster.sh up 2>&1 | tail -2; $K wait --for=delete pod -l app.kubernetes.io/name=bff --timeout=1s > /dev/null 2>&1; sleep 45
for u in 0 1 2; do E[$u]="p$u$RANDOM@example.com"; signup $u "${E[$u]}"; done
$K get netpol bff-egress bff-job-egress web-egress default-deny-egress dns-egress -o yaml > /tmp/rules.yaml
python3 - <<'PY'
import re
s=open('/tmp/rules.yaml').read(); open('/tmp/rules.yaml','w').write(re.sub(r'\n    (resourceVersion|uid|creationTimestamp): .*','',s))
PY
cat > /tmp/probe.js <<'JS'
const net=require('net');const t0=Date.now();const args=process.argv.slice(-1)[0].split(',');const last={};const n={};
const once=(host,port)=>new Promise(r=>{const s=net.connect(port,host);const end=v=>{clearTimeout(t);s.destroy();r(v)};const t=setTimeout(()=>end('막힘'),500);s.on('connect',()=>end('열림'));s.on('error',e=>end(e.code))});
const run=async target=>{const [host,port]=target.split(':');while(Date.now()-t0<Number(process.env.MS||20000)){const at=Date.now()-t0;const v=await once(host,Number(port));if(v!==last[target]){console.log('    '+target+' '+at+'ms '+v);last[target]=v}await new Promise(r=>setTimeout(r,30))}};
Promise.all(args.map(run)).then(()=>process.exit());
JS
ssrloop() { local n=0 u; while [ ! -f /tmp/stop ]; do n=$((n+1)); u=$((n%3)); curl -s -L -m 40 -b /tmp/jar$u -o /tmp/body -w '%{http_code} %{time_total}' localhost:3000/today > /tmp/w; echo "$(cat /tmp/w) $(grep -c "${E[$u]}" /tmp/body)" >> /tmp/log; sleep 0.3; done; }
measure() { echo "--- $1"; shift; rm -f /tmp/stop /tmp/log; ssrloop & L=$!
  $K exec deploy/bff -- env MS=16000 bun -e "$(cat /tmp/probe.js)" postgres:5432,redis:6379 > /tmp/pb & A=$!; $K exec deploy/web -- env MS=16000 node -e "$(cat /tmp/probe.js)" bff:3002,postgres:5432 > /tmp/pw & B=$!
  sleep 4; "$@"; wait $A $B; touch /tmp/stop; wait $L; echo "  SSR"; cut -d' ' -f1,3 /tmp/log | sort | uniq -c; echo "  가장 느림 $(sort -k2 -n /tmp/log | tail -1)"; echo "  BFF의 새 연결"; cat /tmp/pb; echo "  웹의 새 연결"; cat /tmp/pw; }
restore() { $K delete netpol emergency-allow-egress --ignore-not-found > /dev/null; $K apply -f /tmp/rules.yaml > /dev/null; sleep 4; }
once() { $K delete netpol bff-egress bff-job-egress web-egress default-deny-egress dns-egress > /dev/null; }
openfirst() { for p in web-egress bff-egress bff-job-egress dns-egress default-deny-egress; do $K delete netpol $p > /dev/null; sleep 1.5; done; }
denyfirst() { for p in default-deny-egress dns-egress bff-egress web-egress bff-job-egress; do $K delete netpol $p > /dev/null; sleep 1.5; done; }
withallow() { bash /tmp/open.sh; sleep 1; openfirst; $K delete netpol emergency-allow-egress > /dev/null; }
measure '한 번에 지움' once; restore
measure '여는 규칙부터 하나씩(1.5초 간격)' openfirst; restore
measure '막는 규칙부터 하나씩(1.5초 간격)' denyfirst; restore
measure '모두 여는 규칙을 더한 뒤 여는 규칙부터' withallow; restore
echo "=== PR 전체를 되돌릴 때: Service가 먼저 80으로"
svc() { $K patch svc bff --type=json -p "[{\"op\":\"replace\",\"path\":\"/spec/ports/0/port\",\"value\":$1}]" > /dev/null; }
rm -f /tmp/stop /tmp/log; ssrloop & L=$!; sleep 3; svc 80; sleep 40; touch /tmp/stop; wait $L; echo "바꾼 뒤 40초"; cut -d' ' -f1,3 /tmp/log | uniq -c
echo "새 웹이 뜬 뒤"; $K get cm -o name | grep web-config; C=$($K get deploy web -o jsonpath='{.spec.template.spec.containers[0].envFrom[0].configMapRef.name}'); $K patch cm $C --type=merge -p '{"data":{"BFF_INTERNAL_URL":"http://bff"}}' > /dev/null; $K rollout restart deploy/web > /dev/null; $K rollout status deploy/web --timeout=120s | tail -1; sleep 6; ssr 0 "${E[0]}"
exit 0
