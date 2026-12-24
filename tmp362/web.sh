set -uo pipefail
git fetch -q --depth=1 origin 64ebf64285b3d16530a9c69eacc422de4889ff56; git worktree add -q /tmp/main 64ebf64285b3d16530a9c69eacc422de4889ff56
docker build -q -f apps/web/Dockerfile -t w-pr . >/dev/null; (cd /tmp/main; docker build -q -f apps/web/Dockerfile -t w-main . >/dev/null)
node -e "require('http').createServer((q,s)=>{s.setHeader('content-type','application/json');s.setHeader('access-control-allow-origin',q.headers.origin||'*');s.setHeader('access-control-allow-credentials','true');s.setHeader('access-control-allow-headers','content-type,x-client,x-request-id,traceparent');s.end(q.method==='OPTIONS'?'':JSON.stringify({result:{data:{user:null}}}))}).listen(3002)" & B=$!
for s in main:3100 pr:3200; do docker run -d --network host --read-only --tmpfs /tmp --name ${s%:*} -e PORT=${s#*:} -e BFF_PUBLIC_URL=http://localhost:3002 -e BFF_INTERNAL_URL=http://127.0.0.1:3002 w-${s%:*} >/dev/null; done; sleep 4
node --version; node tmp362/ask.mjs; timeout 500 node tmp362/open.mjs; docker logs pr 2>&1 | tail -3 | cut -c1-300; kill $B; exit 0
